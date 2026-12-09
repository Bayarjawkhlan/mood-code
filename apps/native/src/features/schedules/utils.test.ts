import type { ScheduleRunView, ScheduleView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { formatDuration, historyKey, runDurationMs, runStatusText, scheduleActions } from './utils'

const run = (patch: Partial<ScheduleRunView> = {}): ScheduleRunView => ({
  id: 'r1',
  threadId: 't1',
  startedAt: 1_000_000,
  endedAt: 1_000_000 + 90_000,
  status: 'done',
  late: false,
  needsYou: false,
  reason: null,
  ...patch
})

const schedule = (patch: Partial<ScheduleView> = {}): ScheduleView => ({
  id: 's1',
  name: 'Audit',
  description: '',
  enabled: true,
  nextRunAt: null,
  unread: false,
  lastRun: null,
  runCount: 0,
  ...patch
})

const t = (descriptor: { message?: string; values?: Record<string, unknown> }) =>
  (descriptor.message ?? '').replace(/\{(\w+)\}/g, (_, name: string) => String(descriptor.values?.[name]))

describe('scheduleActions', () => {
  it('offers Run now and Pause on an active schedule', () => {
    expect(scheduleActions(schedule())).toEqual([
      { action: 'runNow', disabled: false },
      { action: 'pause', disabled: false }
    ])
  })

  it('offers Resume on a paused one and holds Run now while a run is going', () => {
    const paused = schedule({ enabled: false, lastRun: run({ status: 'running', endedAt: null }) })
    expect(scheduleActions(paused)).toEqual([
      { action: 'runNow', disabled: true },
      { action: 'resume', disabled: false }
    ])
  })
})

describe('runs', () => {
  it('measures a running run up to now', () => {
    expect(runDurationMs(run(), 5_000_000)).toBe(90_000)
    expect(runDurationMs(run({ endedAt: null }), 1_000_000 + 30_000)).toBe(30_000)
  })

  it('formats seconds, minutes and hours', () => {
    expect(formatDuration(t, 42_000)).toBe('42s')
    expect(formatDuration(t, 6 * 60_000)).toBe('6 min')
    expect(formatDuration(t, 125 * 60_000)).toBe('2h 5m')
  })

  it('says a running run that waits on the user needs you', () => {
    expect(runStatusText(t, run({ status: 'running', needsYou: true }))).toBe('Needs you')
    expect(runStatusText(t, run({ status: 'skipped' }))).toBe('Skipped')
  })

  it('changes the History key only when a run starts or the newest one changes', () => {
    const before = schedule({ runCount: 1, lastRun: run({ status: 'running', endedAt: null }) })
    expect(historyKey({ ...before, unread: true, nextRunAt: 5 })).toBe(historyKey(before))
    expect(historyKey({ ...before, lastRun: run() })).not.toBe(historyKey(before))
    expect(historyKey({ ...before, runCount: 2 })).not.toBe(historyKey(before))
  })
})
