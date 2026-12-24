import { lastActivityAt, threadBucket } from '@/features/workspace/order'
import type { LinkedPullRequest, Thread } from '@/features/workspace/types'

const isOpen = (link: LinkedPullRequest) => link.state === 'open' || link.state === 'draft'

const hasOpenPullRequest = (thread: Thread) => (thread.pullRequests ?? []).some(isOpen)

// Only a merge seen happening counts: a thread may name a pull request that was merged long ago.
export const wasJustMerged = (
  before: ReadonlyArray<LinkedPullRequest>,
  after: ReadonlyArray<LinkedPullRequest>
): boolean =>
  !after.some(isOpen) &&
  after.some(
    (link) =>
      link.state === 'merged' &&
      before.some((old) => old.repo === link.repo && old.number === link.number && isOpen(old))
  )

// Snoozed threads and the one on screen are left alone: the user already chose when to come back to them.
const mayBeSettled = (thread: Thread, now: number, viewingThreadId: string | null) =>
  threadBucket(thread, now) === 'active' &&
  thread.environmentId === undefined &&
  thread.pinnedAt === null &&
  thread.turnStartedAt === null &&
  thread.id !== viewingThreadId

type IdleRule = {
  cutoff: number
  now: number
  viewingThreadId: string | null
  keepsUnread: boolean
  keepsOpenPullRequest: boolean
}

export const isIdle = (thread: Thread, rule: IdleRule) =>
  mayBeSettled(thread, rule.now, rule.viewingThreadId) &&
  !(rule.keepsUnread && thread.unread) &&
  !(rule.keepsOpenPullRequest && hasOpenPullRequest(thread)) &&
  lastActivityAt(thread) < rule.cutoff

// 'wait' asks again later; 'drop' is a thread the user went on with after the merge.
export const mergedVerdict = (
  thread: Thread | undefined,
  mergedAt: number,
  now: number,
  viewingThreadId: string | null
): 'settle' | 'wait' | 'drop' => {
  if (!thread || thread.archivedAt !== null || thread.settledAt !== null) return 'drop'
  if ((thread.turnStartedAt ?? 0) > mergedAt) return 'drop'
  return thread.queue.length === 0 && mayBeSettled(thread, now, viewingThreadId) ? 'settle' : 'wait'
}
