import type { Thread, ThreadBucket } from './types'

export const threadBucket = (thread: Thread, now: number): ThreadBucket => {
  if (thread.archivedAt !== null) return 'archived'
  if (thread.settledAt !== null) return 'settled'
  if (thread.snoozedUntil !== null && thread.snoozedUntil > now) return 'snoozed'
  return 'active'
}

export const lastActivityAt = (thread: Thread) => thread.lastTurnEndedAt ?? thread.updatedAt

export const listOrderAt = (thread: Thread) => thread.turnStartedAt ?? lastActivityAt(thread)
