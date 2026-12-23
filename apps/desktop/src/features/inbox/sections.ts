import { isUnlisted } from '@/features/bots/chats'
import { isHiddenThread } from '@/features/workspace/order'
import type { ChatItem, Thread, ToolItem } from '@/features/workspace/types'
import { sliceWhole } from '@/lib/utils'
import { INBOX_SECTIONS, REPLY_LINE_MAX_CHARS, SECTION_OF } from './constants'
import type { Inbox, InboxEntry, InboxReason, InboxScope, InboxSummary, JobThreads, PendingByThread } from './types'

// workspace/utils' listOrderAt, which this file cannot import: that module needs the Tauri runtime.
const listOrderAt = (thread: Thread) => thread.turnStartedAt ?? thread.lastTurnEndedAt ?? thread.updatedAt

const isParked = (thread: Thread, now: number) =>
  thread.settledAt !== null || (thread.snoozedUntil !== null && thread.snoozedUntil > now)

// A schedule run is listed only while it needs the user: a request, or a failure not yet opened, settled or not.
const runReason = (thread: Thread, approvals: number, questions: number): InboxReason | null => {
  if (approvals > 0) return 'approval'
  if (questions > 0) return 'question'
  return thread.unread && thread.turnStartedAt === null && thread.lastTurnStatus === 'failed' ? 'failed' : null
}

// A request or a running turn shows whatever list the thread sits in; a finished turn waits out a snooze or a settle.
export const inboxReason = (thread: Thread, approvals: number, questions: number, now: number): InboxReason | null => {
  if (thread.archivedAt !== null || isHiddenThread(thread) || isUnlisted(thread)) return null
  if (thread.schedule?.role === 'run') return runReason(thread, approvals, questions)
  if (approvals > 0) return 'approval'
  if (questions > 0) return 'question'
  if (thread.turnStartedAt !== null) return 'running'
  if (!thread.unread || isParked(thread, now)) return null
  return thread.lastTurnStatus === 'failed' ? 'failed' : 'done'
}

const NO_JOBS: JobThreads = new Map()

const withJob = (reason: InboxReason | null, job: ReturnType<JobThreads['get']>): InboxReason | null => {
  if (job === undefined || reason === 'approval' || reason === 'question' || reason === 'running') return reason
  if (job === 'quiet') return null
  return reason === 'failed' ? reason : 'job'
}

export const inboxOf = (
  threads: ReadonlyArray<Thread>,
  approvals: PendingByThread,
  questions: PendingByThread,
  now: number,
  jobs: JobThreads = NO_JOBS
): Inbox => {
  const inbox: Inbox = { needsYou: [], working: [], unread: [] }
  const sorted = [...threads].sort((a, b) => listOrderAt(b) - listOrderAt(a))
  for (const thread of sorted) {
    const own = inboxReason(thread, approvals[thread.id]?.length ?? 0, questions[thread.id]?.length ?? 0, now)
    const reason = withJob(own, jobs.get(thread.id))
    if (reason) inbox[SECTION_OF[reason]].push({ thread, reason })
  }
  return inbox
}

// A plain list of ids, so a view that only asks this does not follow every streamed token.
export const waitingProjects = (
  projectIds: ReadonlyArray<string>,
  threads: ReadonlyArray<Thread>,
  approvals: PendingByThread,
  questions: PendingByThread,
  now: number
) => {
  const waiting = new Set<string>()
  for (const thread of threads) {
    if (thread.projectId === null || waiting.has(thread.projectId)) continue
    const reason = inboxReason(thread, approvals[thread.id]?.length ?? 0, questions[thread.id]?.length ?? 0, now)
    if (reason && SECTION_OF[reason] === 'needsYou') waiting.add(thread.projectId)
  }
  return projectIds.filter((id) => waiting.has(id))
}

export const inboxCount = (inbox: Inbox) => inbox.needsYou.length + inbox.unread.length

export const inboxEntries = (inbox: Inbox): Array<InboxEntry> => INBOX_SECTIONS.flatMap((section) => inbox[section])

const computerOf = (thread: Thread) => thread.environmentId ?? null

export const scopedInbox = (inbox: Inbox, scope: InboxScope): Inbox => {
  if (scope.kind === 'everywhere') return inbox
  const keep = (entries: Array<InboxEntry>) =>
    entries.filter((entry) => computerOf(entry.thread) === scope.environmentId)
  return { needsYou: keep(inbox.needsYou), working: keep(inbox.working), unread: keep(inbox.unread) }
}

export const inboxSummary = (inbox: Inbox): InboxSummary => {
  const threads = inboxEntries(inbox).map((entry) => entry.thread)
  const projects = new Set(threads.flatMap((thread) => (thread.projectId === null ? [] : [thread.projectId])))
  const computers = new Set(threads.map(computerOf))
  return { threads: threads.length, projects: projects.size, computers: computers.size }
}

// A selection that left the Inbox falls back to the first thread that needs the user.
export const selectedEntry = (inbox: Inbox, threadId: string | null): InboxEntry | null =>
  inboxEntries(inbox).find((entry) => entry.thread.id === threadId) ?? inbox.needsYou[0] ?? null

export const entryAfter = (inbox: Inbox, threadId: string | null, step: 1 | -1): InboxEntry | null => {
  const entries = inboxEntries(inbox)
  const at = entries.findIndex((entry) => entry.thread.id === threadId)
  if (at === -1) return entries[0] ?? null
  return entries[Math.min(Math.max(at + step, 0), entries.length - 1)] ?? null
}

export const lastTurnTools = (items: ReadonlyArray<ChatItem>): Array<ToolItem> => {
  const start = items.findLastIndex((item) => item.kind === 'user')
  return items.slice(start + 1).filter((item): item is ToolItem => item.kind === 'tool')
}

export const runningTool = (items: ReadonlyArray<ChatItem>): ToolItem | null =>
  lastTurnTools(items).findLast((tool) => tool.output === null) ?? null

export const turnCount = (items: ReadonlyArray<ChatItem>) => items.filter((item) => item.kind === 'user').length

export const lastReply = (items: ReadonlyArray<ChatItem>) => {
  const reply = items.findLast((item) => item.kind === 'assistant')
  return reply?.kind === 'assistant' ? reply.text.trim() || null : null
}

export const clip = (text: string, max: number) => (text.length > max ? `${sliceWhole(text, max - 1)}…` : text)

const isFiller = (line: string) => /^[\s`~\-*_=#>|]*$/.test(line)

export const replyLine = (items: Thread['items']) => {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]
    if (item?.kind !== 'assistant') continue
    const lines = item.text.split('\n')
    for (let at = lines.length - 1; at >= 0; at--) {
      const line = lines[at]?.trim() ?? ''
      if (!isFiller(line)) return clip(line.replace(/^(#+|>|[-*]|\d+\.)\s+/, ''), REPLY_LINE_MAX_CHARS)
    }
  }
  return null
}
