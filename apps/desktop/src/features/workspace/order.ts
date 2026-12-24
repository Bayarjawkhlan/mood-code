import type { Thread, ThreadBucket } from './types'

// Threads the app runs for itself: no list, no notice and no phone shows them.
export const isHiddenThread = (thread: Pick<Thread, 'helper' | 'schedule'>) =>
  thread.helper !== undefined || thread.schedule?.role === 'improve'

export const threadBucket = (thread: Thread, now: number): ThreadBucket => {
  if (thread.archivedAt !== null) return 'archived'
  if (thread.settledAt !== null) return 'settled'
  if (thread.snoozedUntil !== null && thread.snoozedUntil > now) return 'snoozed'
  return 'active'
}

export const lastActivityAt = (thread: Thread) => thread.lastTurnEndedAt ?? thread.updatedAt

export const listOrderAt = (thread: Thread) => thread.turnStartedAt ?? lastActivityAt(thread)
