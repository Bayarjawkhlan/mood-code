import type { ChatItemView } from '@mood-code/protocol'
import { DEFAULT_TRANSCRIPT_LIMIT, MAX_TRANSCRIPT_LIMIT } from '@mood-code/protocol'
import { soulFolder } from '@/features/memory/tree'
import { promptActions } from '@/features/threads/actions'
import { questionsSummary } from '@/features/threads/questions'
import { workFolds } from '@/features/threads/tool-runs'
import type { ChatItem, SubThread, UserItem } from '@/features/workspace/types'
import type { MemoryChange } from '@/lib/ipc'
import { toPromptRequestView } from './bot-views'
import { byteLength, clipBytes } from './clip'
import {
  MESSAGE_TEXT_MAX_BYTES,
  THINKING_TEXT_MAX_BYTES,
  TOOL_DETAIL_MAX_BYTES,
  TOOL_OUTPUT_MAX_BYTES,
  TRANSCRIPT_PAGE_MAX_BYTES
} from './constants'

const MEMORY_VERBS = { added: 'Saved', updated: 'Updated', removed: 'Removed' } as const

const memorySummary = ({ kind, path, label }: MemoryChange) => {
  const project = soulFolder(path)
  return `${MEMORY_VERBS[kind]} ${project === null ? '' : `${project}’s soul: `}${label}`
}

type WorkFolds = ReturnType<typeof workFolds>

const turnChangesOf = ({ fileSnapshot, changes }: UserItem) =>
  changes && fileSnapshot.kind === 'turn' ? { turnChanges: { turn: fileSnapshot.turn, ...changes } } : {}

const promptActionsOf = (item: UserItem) => {
  const actions = promptActions(item)
  return Object.values(actions).some(Boolean) ? { actions } : {}
}

export const toChatItemView = (
  item: ChatItem,
  subThreads: ReadonlyArray<SubThread>,
  folds: WorkFolds
): ChatItemView => {
  switch (item.kind) {
    case 'user': {
      const { text, truncated } = clipBytes(item.text, MESSAGE_TEXT_MAX_BYTES)
      const imageCount = item.images.length
      const workFold = folds.get(item.id)
      return {
        kind: 'user',
        id: item.id,
        text,
        imageCount,
        ...(truncated && { textTruncated: true }),
        ...(workFold && { workFold }),
        ...turnChangesOf(item),
        ...promptActionsOf(item),
        ...(item.request && { request: toPromptRequestView(item.request) })
      }
    }
    case 'assistant': {
      const { text, truncated } = clipBytes(item.text, MESSAGE_TEXT_MAX_BYTES)
      return { kind: 'assistant', id: item.id, text, ...(truncated && { textTruncated: true }) }
    }
    case 'tool': {
      const output = item.output === null ? null : clipBytes(item.output, TOOL_OUTPUT_MAX_BYTES)
      return {
        kind: 'tool',
        id: item.id,
        name: item.name,
        detail: clipBytes(item.detail, TOOL_DETAIL_MAX_BYTES).text,
        output: output?.text ?? null,
        outputTruncated: output?.truncated ?? false,
        isError: item.isError,
        ...(item.added !== undefined && { added: item.added }),
        ...(item.removed !== undefined && { removed: item.removed })
      }
    }
    case 'thinking': {
      const { text, truncated } = clipBytes(item.text, THINKING_TEXT_MAX_BYTES)
      return { kind: 'thinking', id: item.id, text, ...(truncated && { textTruncated: true }) }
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
      return { kind: 'notice', id: item.id, text: clipBytes(item.text, MESSAGE_TEXT_MAX_BYTES).text, tone: item.tone }
    case 'questions': {
      const text = questionsSummary(item.questions, item.answers)
      return { kind: 'notice', id: item.id, text: clipBytes(text, MESSAGE_TEXT_MAX_BYTES).text, tone: 'info' }
    }
    case 'memory':
      return {
        kind: 'memory',
        id: item.id,
        summary: memorySummary(item.change),
        undone: item.undone
      }
    case 'handoff': {
      const { target } = item
      const text =
        item.sendAt === null
          ? `Hand-off to ${target} is waiting to be sent from the desktop.`
          : `Hand-off to ${target} sends on its own in a moment.`
      return { kind: 'notice', id: item.id, text, tone: 'info' }
    }
    case 'threadQuestion': {
      const { title, question, answer } = item
      const text = `${title} asks: ${question}${answer ? `\nAnswer: ${answer.text}` : ''}`
      return { kind: 'notice', id: item.id, text: clipBytes(text, MESSAGE_TEXT_MAX_BYTES).text, tone: 'info' }
    }
    case 'threadHandoff': {
      const { title, status } = item
      const text = {
        asking: `Hand-off to ${title} waits for your answer on the desktop.`,
        sent: `Handed off to ${title}.`,
        declined: `Hand-off to ${title} was declined.`
      }[status]
      return { kind: 'notice', id: item.id, text, tone: 'info' }
    }
    case 'automationProposal': {
      const { sentence, status } = item
      const text = {
        asking: `Waits for your answer on the desktop: ${sentence}`,
        allowed: `Allowed: ${sentence}`,
        declined: `Declined: ${sentence}`,
        expired: `Not answered in time: ${sentence}`
      }[status]
      return {
        kind: 'notice',
        id: item.id,
        text: clipBytes(text, MESSAGE_TEXT_MAX_BYTES).text,
        tone: 'info',
        proposal: { id: item.id, status }
      }
    }
    case 'threadResult': {
      const { text, truncated } = clipBytes(item.text, MESSAGE_TEXT_MAX_BYTES)
      return { kind: 'assistant', id: item.id, text, ...(truncated && { textTruncated: true }) }
    }
  }
}

type TranscriptPage =
  | { ok: true; items: Array<ChatItemView>; hasMore: boolean; hasNewer: boolean }
  | { ok: false; reason: 'staleCursor' }

type PageStart = { type: 'before' | 'after' | 'around'; itemId: string } | null

// Oldest first. The page ends early once it would pass the byte budget; one `around` an item grows on both sides.
export const transcriptPage = (
  items: ReadonlyArray<ChatItem>,
  subThreads: ReadonlyArray<SubThread>,
  from: PageStart,
  limit: number | null
): TranscriptPage => {
  const at = from === null ? items.length : items.findIndex((item) => item.id === from.itemId)
  if (at < 0) return { ok: false, reason: 'staleCursor' }
  const wanted = Math.min(Math.max(limit ?? DEFAULT_TRANSCRIPT_LIMIT, 1), MAX_TRANSCRIPT_LIMIT)
  const page: Array<ChatItemView> = []
  const folds = workFolds(items)
  let bytes = 0
  let start = from?.type === 'after' ? at + 1 : at
  let end = start
  const take = (side: 'older' | 'newer') => {
    const item = items[side === 'older' ? start - 1 : end]
    if (!item || page.length >= wanted) return false
    const view = toChatItemView(item, subThreads, folds)
    const size = byteLength(JSON.stringify(view))
    if (page.length > 0 && bytes + size > TRANSCRIPT_PAGE_MAX_BYTES) return false
    bytes += size
    if (side === 'older') {
      page.unshift(view)
      start--
    } else {
      page.push(view)
      end++
    }
    return true
  }
  let isOlderOpen = from?.type !== 'after'
  let isNewerOpen = from?.type === 'after' || from?.type === 'around'
  while (isOlderOpen || isNewerOpen) {
    if (isNewerOpen) isNewerOpen = take('newer')
    if (isOlderOpen) isOlderOpen = take('older')
  }
  return { ok: true, items: page, hasMore: start > 0, hasNewer: end < items.length }
}
