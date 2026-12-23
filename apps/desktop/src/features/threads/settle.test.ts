import { describe, expect, it } from 'vitest'
import type { LinkedPullRequest, Thread } from '@/features/workspace/types'
import { isIdle, mergedVerdict, wasJustMerged } from './settle'

const thread = (extra: Partial<Thread> = {}) =>
  ({
    id: 't',
    updatedAt: 5,
    lastTurnEndedAt: null,
    turnStartedAt: null,
    settledAt: null,
    archivedAt: null,
    snoozedUntil: null,
    pinnedAt: null,
    unread: false,
    queue: [],
    ...extra
  }) as Thread

const link = (number: number, state: LinkedPullRequest['state']) =>
  ({ repo: 'a/b', number, state }) as LinkedPullRequest

const rule = { cutoff: 10, now: 20, viewingThreadId: null, keepsUnread: false, keepsOpenPullRequest: true }

describe('settling idle threads', () => {
  it('keeps a thread with an open pull request only while the setting is on', () => {
    const open = thread({ pullRequests: [link(1, 'merged'), link(2, 'draft')] })
    expect(isIdle(thread(), rule)).toBe(true)
    expect(isIdle(open, rule)).toBe(false)
    expect(isIdle(open, { ...rule, keepsOpenPullRequest: false })).toBe(true)
    expect(isIdle(thread({ pullRequests: [link(1, 'closed')] }), rule)).toBe(true)
  })

  it('leaves running, pinned, snoozed, recent and shown threads alone', () => {
    for (const extra of [{ turnStartedAt: 1 }, { pinnedAt: 1 }, { snoozedUntil: 99 }, { updatedAt: 15 }])
      expect(isIdle(thread(extra), rule)).toBe(false)
    expect(isIdle(thread(), { ...rule, viewingThreadId: 't' })).toBe(false)
  })
})

describe('settling merged threads', () => {
  it('counts a merge it saw, not a pull request that was merged before it was linked', () => {
    expect(wasJustMerged([link(1, 'open')], [link(1, 'merged')])).toBe(true)
    expect(wasJustMerged([link(1, null)], [link(1, 'merged')])).toBe(false)
    expect(wasJustMerged([link(1, 'merged')], [link(1, 'merged')])).toBe(false)
    expect(wasJustMerged([link(1, 'open')], [link(1, 'closed')])).toBe(false)
  })

  it('waits for the other pull requests of the thread', () => {
    expect(wasJustMerged([link(1, 'open'), link(2, 'open')], [link(1, 'merged'), link(2, 'open')])).toBe(false)
  })

  it('waits while the thread is on screen or its turn still runs, and drops one that went on', () => {
    expect(mergedVerdict(thread(), 10, 20, null)).toBe('settle')
    expect(mergedVerdict(thread(), 10, 20, 't')).toBe('wait')
    expect(mergedVerdict(thread({ queue: [{} as Thread['queue'][number]] }), 10, 20, null)).toBe('wait')
    expect(mergedVerdict(thread({ turnStartedAt: 8 }), 10, 20, null)).toBe('wait')
    expect(mergedVerdict(thread({ turnStartedAt: 12 }), 10, 20, null)).toBe('drop')
    expect(mergedVerdict(thread({ settledAt: 12 }), 10, 20, null)).toBe('drop')
    expect(mergedVerdict(undefined, 10, 20, null)).toBe('drop')
  })
})
