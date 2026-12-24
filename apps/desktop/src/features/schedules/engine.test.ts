import { describe, expect, it } from 'vitest'
import type { Thread } from '@/features/workspace/types'
import type { AutomationWhen } from '@/lib/ipc'
import {
  decideStart,
  hourlyLimitEnds,
  isCompleted,
  isInLoop,
  matchesOutcome,
  nextTryAt,
  settledState,
  startedLastHour
} from './engine'
import type { StartInput } from './engine'

const input = (patch: Partial<StartInput> = {}): StartInput => ({
  overlap: 'skip',
  isGoing: false,
  isEvent: false,
  hasOwnWorktree: false,
  waiting: { times: 0, events: 0 },
  startedLastHour: 0,
  ...patch
})

describe('decideStart', () => {
  it('starts when nothing is going and skips by default when something is', () => {
    expect(decideStart(input())).toEqual({ type: 'start' })
    expect(decideStart(input({ isGoing: true }))).toEqual({ type: 'drop', why: 'running' })
    expect(decideStart(input({ isGoing: true, isEvent: true }))).toEqual({ type: 'drop', why: 'running' })
  })

  it('keeps one waiting run of a schedule and twenty of events', () => {
    const waits = input({ overlap: 'wait', isGoing: true })
    expect(decideStart(waits)).toEqual({ type: 'wait', why: 'running' })
    expect(decideStart({ ...waits, waiting: { times: 1, events: 0 } })).toEqual({ type: 'drop', why: 'queueFull' })
    const event = { ...waits, isEvent: true }
    expect(decideStart({ ...event, waiting: { times: 1, events: 19 } })).toEqual({ type: 'wait', why: 'running' })
    expect(decideStart({ ...event, waiting: { times: 0, events: 20 } })).toEqual({ type: 'drop', why: 'queueFull' })
  })

  it('runs side by side only when each run has its own worktree', () => {
    const parallel = input({ overlap: 'parallel', isGoing: true })
    expect(decideStart({ ...parallel, hasOwnWorktree: true })).toEqual({ type: 'start' })
    expect(decideStart(parallel)).toEqual({ type: 'drop', why: 'running' })
  })

  it('holds runs back at the hourly limit instead of dropping them, and keeps their order', () => {
    expect(decideStart(input({ startedLastHour: 60 }))).toEqual({ type: 'wait', why: 'hourlyLimit' })
    expect(decideStart(input({ isEvent: true, waiting: { times: 0, events: 3 } }))).toEqual({
      type: 'wait',
      why: 'hourlyLimit'
    })
  })
})

describe('hourly limit', () => {
  const HOUR = 3_600_000
  const NOW = 10 * HOUR

  it('counts only the last hour and says when a place frees up', () => {
    expect(startedLastHour([NOW - HOUR, NOW - HOUR + 1, NOW, NOW + 5], NOW)).toBe(2)
    const starts = Array.from({ length: 60 }, (_, index) => NOW - HOUR / 2 + index)
    expect(hourlyLimitEnds(starts, NOW)).toBe(NOW + HOUR / 2)
    expect(hourlyLimitEnds(starts.slice(1), NOW)).toBeNull()
  })
})

describe('nextTryAt', () => {
  const failed = { status: 'failed', isFinal: false } as const

  it('tries again after 1, 5 and 15 minutes, as often as allowed', () => {
    expect(nextTryAt(failed, 1, 3, 0)).toBe(60_000)
    expect(nextTryAt(failed, 2, 3, 0)).toBe(300_000)
    expect(nextTryAt({ ...failed, status: 'timedOut' }, 3, 3, 0)).toBe(900_000)
    expect(nextTryAt(failed, 4, 3, 0)).toBeNull()
    expect(nextTryAt(failed, 1, 0, 0)).toBeNull()
  })

  it('never after success, a stop, a refused permission or a mistake in the settings', () => {
    expect(nextTryAt({ status: 'done', isFinal: false }, 1, 3, 0)).toBeNull()
    expect(nextTryAt({ status: 'stopped', isFinal: false }, 1, 3, 0)).toBeNull()
    expect(nextTryAt({ status: 'failed', isFinal: true }, 1, 3, 0)).toBeNull()
  })
})

const thread = (id: string, patch: Partial<Thread> = {}) =>
  ({ id, turnStartedAt: null, lastTurnStatus: 'done', items: [], queue: [], ...patch }) as Thread

const under = (parentId: string) => ({ threadId: parentId }) as Thread['parent']

describe('settledState', () => {
  const noMail = () => false

  it('follows the run’s own thread', () => {
    expect(settledState([], 'a', noMail)).toEqual({ state: 'gone' })
    expect(settledState([thread('a', { lastTurnStatus: null })], 'a', noMail)).toEqual({ state: 'going' })
    expect(settledState([thread('a', { turnStartedAt: 5 })], 'a', noMail)).toEqual({ state: 'going' })
    expect(settledState([thread('a', { lastTurnStatus: 'failed' })], 'a', noMail)).toEqual({
      state: 'settled',
      status: 'failed'
    })
  })

  it('waits for sub-threads at any depth and for their results', () => {
    const child = thread('b', { parent: under('a') })
    const busy = thread('c', { parent: under('b'), turnStartedAt: 1 })
    expect(settledState([thread('a'), child, busy], 'a', noMail)).toEqual({ state: 'going' })
    const idle = { ...busy, turnStartedAt: null }
    expect(settledState([thread('a'), child, idle], 'a', noMail)).toEqual({ state: 'settled', status: 'done' })
    expect(settledState([thread('a'), child, idle], 'a', (id) => id === 'a')).toEqual({ state: 'going' })
  })

  it('waits for a usage limit to reset and for queued prompts of a good turn', () => {
    const limited = thread('a', { lastTurnStatus: 'failed', limit: { hitAt: 1, resetsAt: 9, resumeAt: 9 } })
    expect(settledState([limited], 'a', noMail)).toEqual({ state: 'going' })
    const queue = [{ id: 'q', text: 'more', images: [], by: 'owner' as const }]
    expect(settledState([thread('a', { queue })], 'a', noMail)).toEqual({ state: 'going' })
    expect(settledState([thread('a', { queue, lastTurnStatus: 'stopped' })], 'a', noMail)).toEqual({
      state: 'settled',
      status: 'stopped'
    })
  })
})

describe('isInLoop', () => {
  const after = (scheduleId: string) => ({ when: { type: 'after', scheduleId, outcome: 'finished' } as AutomationWhen })
  const daily = { when: { type: 'schedule', repeat: { type: 'daily', hour: 1, minute: 0 } } as AutomationWhen }

  it('finds an automation that would start itself again, directly or through others', () => {
    const others = [
      { id: 'b', triggers: [after('a')] },
      { id: 'c', triggers: [daily, after('b')] }
    ]
    expect(isInLoop(others, { id: 'a', triggers: [after('a')] })).toBe(true)
    expect(isInLoop(others, { id: 'a', triggers: [after('c')] })).toBe(true)
    expect(isInLoop(others, { id: 'a', triggers: [daily] })).toBe(false)
    expect(isInLoop(others, { id: 'd', triggers: [after('c'), after('b')] })).toBe(false)
  })

  it('ends on a loop it is not part of', () => {
    const loop = [
      { id: 'x', triggers: [after('y')] },
      { id: 'y', triggers: [after('x')] }
    ]
    expect(isInLoop(loop, { id: 'a', triggers: [after('x')] })).toBe(false)
  })
})

describe('outcomes and one-time triggers', () => {
  it('match the endings an automation waits for', () => {
    expect(matchesOutcome('failed', 'timedOut')).toBe(true)
    expect(matchesOutcome('succeeded', 'done')).toBe(true)
    expect(matchesOutcome('succeeded', 'stopped')).toBe(false)
    expect(matchesOutcome('finished', 'skipped')).toBe(false)
  })

  it('complete an automation only when nothing else can start it', () => {
    const once = (at: number, anchorAt: number) => ({ id: String(at), anchorAt, when: { type: 'once', at } as const })
    expect(isCompleted([once(10, 10)])).toBe(true)
    expect(isCompleted([once(10, 10), once(20, 10)])).toBe(false)
    expect(isCompleted([once(10, 10), { id: 'w', anchorAt: 0, when: { type: 'webCall' } }])).toBe(false)
    expect(isCompleted([])).toBe(false)
  })
})
