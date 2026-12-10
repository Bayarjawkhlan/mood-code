import type { Thread } from '@/features/workspace/types'
import { sliceWhole } from '@/lib/utils'
import { REPLY_LINE_MAX_CHARS, SECTION_OF } from './constants'
import type { Inbox, InboxReason, PendingByThread } from './types'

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
  if (thread.archivedAt !== null || thread.schedule?.role === 'improve') return null
  if (thread.schedule?.role === 'run') return runReason(thread, approvals, questions)
  if (approvals > 0) return 'approval'
  if (questions > 0) return 'question'
  if (thread.turnStartedAt !== null) return 'running'
  if (!thread.unread || isParked(thread, now)) return null
  return thread.lastTurnStatus === 'failed' ? 'failed' : 'done'
}

export const inboxOf = (
  threads: ReadonlyArray<Thread>,
  approvals: PendingByThread,
  questions: PendingByThread,
  now: number
): Inbox => {
  const inbox: Inbox = { needsYou: [], working: [], unread: [] }
  const sorted = [...threads].sort((a, b) => listOrderAt(b) - listOrderAt(a))
  for (const thread of sorted) {
    const reason = inboxReason(thread, approvals[thread.id]?.length ?? 0, questions[thread.id]?.length ?? 0, now)
    if (reason) inbox[SECTION_OF[reason]].push({ thread, reason })
  }
  return inbox
}

export const inboxCount = (inbox: Inbox) => inbox.needsYou.length + inbox.unread.length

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
