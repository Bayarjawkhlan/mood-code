import { describe, expect, it } from 'vitest'
import type { Inbox } from '@/features/inbox/types'
import type { Schedule, ScheduleRun } from '@/features/schedules/types'
import type { Thread } from '@/features/workspace/types'
import { inboxView, isStale, repeatKey, toScheduleRunView, toScheduleView } from './schedule-views'
import type { RunContext } from './schedule-views'

const NOW = 1_800_000_000_000

const thread = (id: string) => ({ id }) as Thread

const run = (patch: Partial<ScheduleRun> = {}): ScheduleRun => ({
  id: 'r1',
  threadId: 't1',
  dueAt: NOW - 60_000,
  startedAt: NOW - 60_000,
  endedAt: NOW - 30_000,
  status: 'done',
  late: false,
  reason: null,
  environmentId: null,
  ...patch
})

const schedule = (patch: Partial<Schedule> = {}): Schedule => ({
  id: 's1',
  name: 'Weekday repo audit',
  description: 'Check the repo.',
  folder: null,
  runsOn: null,
  choice: { instanceId: 'claude', model: null, effort: null, fast: false, ultracode: false, access: 'auto' },
  repeat: { type: 'weekdays', hour: 9, minute: 0 },
  enabled: true,
  suggestImprovements: false,
  anchorAt: NOW,
  improveThreadId: null,
  unread: false,
  createdAt: NOW - 86_400_000,
  history: [],
  ...patch
})

const context = (waiting: Array<string> = []): RunContext => ({
  isWaiting: (threadId) => waiting.includes(threadId),
  environmentName: (environmentId) => (environmentId === 'env-1' ? 'Build box' : environmentId)
})

describe('inboxView', () => {
  it('sends thread ids with their reason and counts needs you plus unread', () => {
    const inbox: Inbox = {
      needsYou: [
        { thread: thread('a'), reason: 'approval' },
        { thread: thread('b'), reason: 'failed' }
      ],
      working: [{ thread: thread('c'), reason: 'running' }],
      unread: [{ thread: thread('d'), reason: 'done' }]
    }
    expect(inboxView(inbox)).toEqual({
      needsYou: [
        { threadId: 'a', reason: 'approval' },
        { threadId: 'b', reason: 'failed' }
      ],
      working: [{ threadId: 'c', reason: 'running' }],
      unread: [{ threadId: 'd', reason: 'done' }],
      count: 3
    })
  })
})

describe('toScheduleRunView', () => {
  it('marks a running run that waits on the user, and names its environment', () => {
    const waiting = run({ status: 'running', endedAt: null, environmentId: 'env-1' })
    expect(toScheduleRunView(waiting, context(['t1']))).toEqual({
      id: 'r1',
      threadId: 't1',
      startedAt: NOW - 60_000,
      endedAt: null,
      status: 'running',
      late: false,
      needsYou: true,
      reason: null,
      environmentName: 'Build box'
    })
  })

  it('never marks a finished or skipped run as needing the user', () => {
    expect(toScheduleRunView(run(), context(['t1'])).needsYou).toBe(false)
    const skipped = run({ threadId: null, status: 'skipped', reason: 'still running' })
    expect(toScheduleRunView(skipped, context(['t1']))).toMatchObject({ needsYou: false, reason: 'still running' })
    expect(toScheduleRunView(skipped, context())).not.toHaveProperty('environmentName')
  })
})

describe('toScheduleView', () => {
  it('shows the newest run as the last one and counts every run', () => {
    const view = toScheduleView(
      schedule({ unread: true, history: [run({ id: 'r2' }), run()] }),
      NOW + 3_600_000,
      context()
    )
    expect(view).toMatchObject({ id: 's1', enabled: true, nextRunAt: NOW + 3_600_000, unread: true, runCount: 2 })
    expect(view.lastRun?.id).toBe('r2')
  })

  it('has no next run while paused', () => {
    const view = toScheduleView(schedule({ enabled: false }), NOW + 3_600_000, context())
    expect(view).toMatchObject({ enabled: false, nextRunAt: null, lastRun: null, runCount: 0 })
  })
})

describe('next run cache', () => {
  it('keys on the repeat alone', () => {
    expect(repeatKey(schedule())).toBe(repeatKey(schedule({ id: 's2', anchorAt: 0 })))
    expect(repeatKey(schedule())).not.toBe(repeatKey(schedule({ repeat: { type: 'manual' } })))
  })

  it('goes stale once the cached time has passed, never for a repeat without one', () => {
    expect(isStale(undefined, NOW)).toBe(true)
    expect(isStale({ at: NOW + 1 }, NOW)).toBe(false)
    expect(isStale({ at: NOW }, NOW)).toBe(true)
    expect(isStale({ at: null }, NOW)).toBe(false)
  })
})
