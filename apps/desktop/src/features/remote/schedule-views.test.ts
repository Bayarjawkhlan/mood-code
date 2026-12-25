import { i18n } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import type { Inbox } from '@/features/inbox/types'
import type { Schedule, ScheduleRun } from '@/features/schedules/types'
import type { Thread } from '@/features/workspace/types'
import { inboxView, toScheduleRunView, toScheduleView } from './schedule-views'
import type { RunContext } from './schedule-views'

i18n.loadAndActivate({ locale: 'en', messages: {} })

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
  trigger: { kind: 'schedule', triggerId: null, detail: null, url: null },
  eventId: null,
  after: null,
  failedTries: [],
  retryAt: null,
  result: null,
  tokens: null,
  costUsd: null,
  files: null,
  branch: null,
  pullRequest: null,
  ...patch
})

const schedule = (patch: Partial<Schedule> = {}): Schedule => ({
  id: 's1',
  name: 'Weekday repo audit',
  description: 'Check the repo.',
  folder: null,
  runsOn: null,
  choice: { instanceId: 'claude', model: null, effort: null, fast: false, ultracode: false, access: 'auto' },
  workspace: 'none',
  triggers: [],
  problem: null,
  missed: { type: 'run' },
  overlap: 'skip',
  check: null,
  retries: 0,
  timeLimitMinutes: null,
  session: 'fresh',
  ifAsked: 'refuse',
  tell: 'every',
  enabled: true,
  suggestImprovements: false,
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

const NO_JOBS = { byThread: new Map<string, string>(), alone: [] }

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
    expect(inboxView(inbox, NO_JOBS)).toEqual({
      needsYou: [
        { threadId: 'a', reason: 'approval' },
        { threadId: 'b', reason: 'failed' }
      ],
      working: [{ threadId: 'c', reason: 'running' }],
      unread: [{ threadId: 'd', reason: 'done' }],
      count: 3
    })
  })

  it('sends a job that needs the user as a question, not as a failure', () => {
    const entry = { thread: thread('j'), reason: 'job' as const }
    const jobs = { byThread: new Map([['j', 'job-1']]), alone: [] }
    const sent = inboxView({ needsYou: [entry], working: [], unread: [] }, jobs)
    expect(sent).toMatchObject({ needsYou: [{ threadId: 'j', reason: 'question', jobId: 'job-1' }], count: 1 })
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

  it('never sends what a check printed', () => {
    const skipped = run({ threadId: null, status: 'skipped', reason: 'by its check, exit code 1', result: 'TOKEN=abc' })
    expect(JSON.stringify(toScheduleRunView(skipped, context()))).not.toContain('TOKEN')
  })
})

describe('outcomes the phone does not know', () => {
  it('go out as the nearest one it does, with the reason in words', () => {
    expect(toScheduleRunView(run({ status: 'timedOut' }), context())).toMatchObject({
      status: 'failed',
      reason: 'ran out of time'
    })
    expect(toScheduleRunView(run({ status: 'queued', threadId: null }), context())).toMatchObject({
      status: 'running',
      needsYou: false,
      reason: 'waiting to start'
    })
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
