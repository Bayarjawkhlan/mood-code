import type {
  ApprovalView,
  ChatItemView,
  Event,
  ProjectView,
  SubThreadView,
  ThreadStatus,
  ThreadSummary
} from '@mood-code/protocol'
import { DEFAULT_TRANSCRIPT_LIMIT, MAX_TRANSCRIPT_LIMIT } from '@mood-code/protocol'

import type { PendingApproval } from '@/features/threads/types'
import type { ChatItem, Project, SubThread, Thread } from '@/features/workspace/types'
import { lastActivityAt, projectColor, projectShortName, runningSubagents } from '@/features/workspace/utils'

import {
  APPROVAL_DETAIL_MAX_BYTES,
  PREVIEW_MAX_CHARS,
  TOOL_DETAIL_MAX_BYTES,
  TOOL_OUTPUT_MAX_BYTES,
  TRANSCRIPT_PAGE_MAX_BYTES
} from './constants'
import type { Published, PublishedTranscript, PublishInput, PublishResult, TranscriptKey } from './types'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const byteLength = (text: string) => encoder.encode(text).length

// Cuts on a UTF-8 boundary: a split character decodes to U+FFFD, which is dropped.
export const clipBytes = (text: string, maxBytes: number) => {
  if (text.length * 3 <= maxBytes) return { text, truncated: false }
  const bytes = encoder.encode(text)
  if (bytes.length <= maxBytes) return { text, truncated: false }
  return { text: decoder.decode(bytes.subarray(0, maxBytes)).replace(/�+$/, ''), truncated: true }
}

const NO_APPROVALS: ReadonlyArray<PendingApproval> = []

export const threadStatus = (thread: Thread, approvals: number, now: number): ThreadStatus => {
  if (approvals > 0) return 'waitingApproval'
  if (thread.turnStartedAt !== null) return 'running'
  if (thread.settledAt !== null) return 'settled'
  if (thread.snoozedUntil !== null && thread.snoozedUntil > now) return 'snoozed'
  return 'idle'
}

const previewOf = (items: ReadonlyArray<ChatItem>) => {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]
    if (item?.kind !== 'assistant' && item?.kind !== 'user') continue
    const text = item.text.replace(/\s+/g, ' ').trim()
    if (text.length === 0) continue
    return text.length > PREVIEW_MAX_CHARS ? `${text.slice(0, PREVIEW_MAX_CHARS - 1)}…` : text
  }
  return ''
}

export const toThreadSummary = (
  thread: Thread,
  approvals: ReadonlyArray<PendingApproval>,
  now: number
): ThreadSummary => ({
  id: thread.id,
  projectId: thread.projectId,
  title: thread.title,
  agent: thread.agent,
  status: threadStatus(thread, approvals.length, now),
  turnStartedAt: thread.turnStartedAt,
  lastActivityAt: lastActivityAt(thread),
  unread: thread.unread,
  pinned: thread.pinnedAt !== null,
  snoozedUntil: thread.snoozedUntil,
  settledAt: thread.settledAt,
  pendingApprovals: approvals.length,
  queued: thread.queue.length,
  subThreadsRunning: runningSubagents(thread),
  limit: thread.limit ? { resetsAt: thread.limit.resetsAt } : null,
  preview: previewOf(thread.items)
})

export const toProjectView = (project: Project): ProjectView => ({
  id: project.id,
  name: project.name,
  path: project.path,
  shortName: projectShortName(project),
  color: projectColor(project).id,
  pinned: project.pinned,
  archived: project.archived === true
})

export const toSubThreadView = (sub: SubThread): SubThreadView => ({
  id: sub.id,
  kind: sub.kind,
  title: sub.title,
  description: sub.description,
  status: sub.status,
  createdAt: sub.createdAt,
  endedAt: sub.endedAt ?? null
})

export const toApprovalView = (approval: PendingApproval): ApprovalView => ({
  requestId: approval.requestId,
  kind: approval.kind,
  tool: approval.tool,
  detail: clipBytes(approval.detail, APPROVAL_DETAIL_MAX_BYTES).text
})

const MEMORY_VERBS = { added: 'Saved', updated: 'Updated', removed: 'Removed' } as const

export const toChatItemView = (item: ChatItem, subThreads: ReadonlyArray<SubThread>): ChatItemView => {
  switch (item.kind) {
    case 'user':
      return { kind: 'user', id: item.id, text: item.text, imageCount: item.images.length }
    case 'assistant':
      return { kind: 'assistant', id: item.id, text: item.text }
    case 'tool': {
      const output = item.output === null ? null : clipBytes(item.output, TOOL_OUTPUT_MAX_BYTES)
      return {
        kind: 'tool',
        id: item.id,
        name: item.name,
        detail: clipBytes(item.detail, TOOL_DETAIL_MAX_BYTES).text,
        output: output?.text ?? null,
        outputTruncated: output?.truncated ?? false,
        isError: item.isError
      }
    }
    case 'subThread': {
      const sub = subThreads.find((candidate) => candidate.id === item.subThreadId)
      return {
        kind: 'subThread',
        id: item.id,
        subThreadId: item.subThreadId,
        subKind: sub?.kind ?? 'subagent',
        title: sub?.title ?? 'Sub-thread',
        status: sub?.status ?? 'stopped'
      }
    }
    case 'notice':
      return { kind: 'notice', id: item.id, text: item.text, tone: item.tone }
    case 'memory':
      return {
        kind: 'memory',
        id: item.id,
        summary: `${MEMORY_VERBS[item.change.kind]} ${item.change.label}`,
        undone: item.undone
      }
  }
}

export type TranscriptPage =
  { ok: true; items: Array<ChatItemView>; hasMore: boolean } | { ok: false; reason: 'staleCursor' }

// Oldest first; `before` is an item id, and the page stops early once it would pass the byte budget.
export const transcriptPage = (
  items: ReadonlyArray<ChatItem>,
  subThreads: ReadonlyArray<SubThread>,
  before: string | null,
  limit: number | null
): TranscriptPage => {
  const end = before === null ? items.length : items.findIndex((item) => item.id === before)
  if (end < 0) return { ok: false, reason: 'staleCursor' }
  const wanted = Math.min(Math.max(limit ?? DEFAULT_TRANSCRIPT_LIMIT, 1), MAX_TRANSCRIPT_LIMIT)
  const page: Array<ChatItemView> = []
  let bytes = 0
  let start = end
  while (start > 0 && page.length < wanted) {
    const item = items[start - 1]
    if (!item) break
    const view = toChatItemView(item, subThreads)
    const size = byteLength(JSON.stringify(view))
    if (page.length > 0 && bytes + size > TRANSCRIPT_PAGE_MAX_BYTES) break
    bytes += size
    page.push(view)
    start--
  }
  return { ok: true, items: page.reverse(), hasMore: start > 0 }
}

export const transcriptKey = (threadId: string, subThreadId: string | null): TranscriptKey =>
  subThreadId === null ? threadId : `${threadId}/${subThreadId}`

export const emptyPublished = (): Published => ({ threads: new Map(), approvals: new Map(), transcripts: new Map() })

const sameView = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const transcriptEvents = (
  threadId: string,
  subThreadId: string | null,
  items: ReadonlyArray<ChatItem>,
  subThreads: ReadonlyArray<SubThread>,
  previous: PublishedTranscript,
  nextEpoch: (key: TranscriptKey) => string
): { events: Array<Event>; next: PublishedTranscript } => {
  const location = subThreadId === null ? { threadId } : { threadId, subThreadId }
  const rewound =
    items.length < previous.items.length || previous.items.some((item, index) => items[index]?.id !== item.id)
  if (rewound) {
    const views = items.map((item) => toChatItemView(item, subThreads))
    return {
      events: [{ type: 'transcriptReset', ...location, epoch: nextEpoch(transcriptKey(threadId, subThreadId)) }],
      next: { items, views, subThreads }
    }
  }
  const events: Array<Event> = []
  const views = [...previous.views]
  const subThreadsChanged = subThreads !== previous.subThreads
  items.forEach((item, index) => {
    const before = previous.items[index]
    const beforeView = previous.views[index]
    if (before === item && !(subThreadsChanged && item.kind === 'subThread')) return
    const view = toChatItemView(item, subThreads)
    views[index] = view
    if (!before || !beforeView) {
      events.push({ type: 'chatItemAppended', ...location, item: view })
      return
    }
    if (sameView(view, beforeView)) return
    if (view.kind === 'assistant' && beforeView.kind === 'assistant' && view.text.startsWith(beforeView.text)) {
      events.push({
        type: 'chatItemStreaming',
        ...location,
        itemId: view.id,
        append: view.text.slice(beforeView.text.length)
      })
      return
    }
    events.push({ type: 'chatItemUpdated', ...location, item: view })
  })
  return { events, next: { items, views, subThreads } }
}

export const baselineTranscript = (
  items: ReadonlyArray<ChatItem>,
  subThreads: ReadonlyArray<SubThread>
): PublishedTranscript => ({ items, views: items.map((item) => toChatItemView(item, subThreads)), subThreads })

const approvalEvents = (
  threadId: string,
  previous: ReadonlyArray<PendingApproval>,
  current: ReadonlyArray<PendingApproval>
): Array<Event> => {
  if (previous === current) return []
  const had = new Set(previous.map((approval) => approval.requestId))
  const has = new Set(current.map((approval) => approval.requestId))
  return [
    ...current
      .filter((approval) => !had.has(approval.requestId))
      .map((approval): Event => ({ type: 'permissionRequested', threadId, approval: toApprovalView(approval) })),
    ...previous
      .filter((approval) => !has.has(approval.requestId))
      .map((approval): Event => ({ type: 'permissionResolved', threadId, requestId: approval.requestId }))
  ]
}

// Threads are compared by identity, so only threads that changed since the last tick are projected again.
export const diffPublished = (
  previous: Published,
  input: PublishInput,
  nextEpoch: (key: TranscriptKey) => string
): PublishResult => {
  const { threads, approvals, watched, now } = input
  const events: Array<Event> = []
  const listEvents: Array<Event> = []
  const endedEvents: Array<Event> = []
  const next: Published = { threads: new Map(), approvals: new Map(), transcripts: new Map() }

  for (const thread of threads) {
    if (thread.archivedAt !== null) continue
    const pending = approvals[thread.id] ?? NO_APPROVALS
    const before = previous.threads.get(thread.id)
    const beforeApprovals = previous.approvals.get(thread.id) ?? NO_APPROVALS
    const snoozeEnded =
      before?.summary.status === 'snoozed' && thread.snoozedUntil !== null && thread.snoozedUntil <= now
    if (before && before.thread === thread && beforeApprovals === pending && !snoozeEnded) {
      next.threads.set(thread.id, before)
    } else {
      const summary = toThreadSummary(thread, pending, now)
      next.threads.set(thread.id, { thread, summary })
      if (!before) listEvents.push({ type: 'threadCreated', thread: summary })
      else if (!sameView(before.summary, summary)) listEvents.push({ type: 'threadUpdated', thread: summary })
      if (before && before.thread.turnStartedAt !== null && thread.turnStartedAt === null) {
        endedEvents.push({
          type: 'turnEnded',
          threadId: thread.id,
          status: thread.lastTurnStatus ?? 'done',
          durationMs: thread.lastTurnDurationMs
        })
      }
    }
    if (pending.length > 0 || beforeApprovals.length > 0) {
      events.push(...approvalEvents(thread.id, beforeApprovals, pending))
      if (pending.length > 0) next.approvals.set(thread.id, pending)
    }
    if (!watched.has(thread.id)) continue
    const sources: Array<{ subThreadId: string | null; items: ReadonlyArray<ChatItem> }> = [
      { subThreadId: null, items: thread.items },
      ...thread.subThreads.map((sub) => ({ subThreadId: sub.id, items: sub.items }))
    ]
    for (const source of sources) {
      const key = transcriptKey(thread.id, source.subThreadId)
      const published = previous.transcripts.get(key)
      if (!published) {
        next.transcripts.set(key, baselineTranscript(source.items, thread.subThreads))
        continue
      }
      if (published.items === source.items && published.subThreads === thread.subThreads) {
        next.transcripts.set(key, published)
        continue
      }
      const diff = transcriptEvents(
        thread.id,
        source.subThreadId,
        source.items,
        thread.subThreads,
        published,
        nextEpoch
      )
      events.push(...diff.events)
      next.transcripts.set(key, diff.next)
    }
  }
  for (const id of previous.threads.keys()) {
    if (!next.threads.has(id)) listEvents.push({ type: 'threadRemoved', threadId: id })
  }
  return { events: [...events, ...listEvents, ...endedEvents], next }
}
