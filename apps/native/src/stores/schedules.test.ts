import type { ScheduleView } from '@mood-code/protocol'
import { beforeEach, describe, expect, it } from 'vitest'

import { patchSchedule, resetSchedules, setScheduleHistory, setSchedules, useSchedules } from './schedules'

const schedule = (id: string, patch: Partial<ScheduleView> = {}): ScheduleView => ({
  id,
  name: id,
  description: '',
  enabled: true,
  nextRunAt: null,
  unread: false,
  lastRun: null,
  runCount: 0,
  ...patch
})

describe('schedules store', () => {
  beforeEach(() => resetSchedules())

  it('replaces the listed schedule with the one a History fetch returns', () => {
    setSchedules([schedule('a'), schedule('b')], false)
    setScheduleHistory(schedule('b', { unread: false, runCount: 1 }), [])
    expect(useSchedules.getState().schedules?.map((item) => item.runCount)).toEqual([0, 1])
    expect(useSchedules.getState().runs.b).toEqual([])
  })

  it('patches one schedule and leaves an unloaded list alone', () => {
    patchSchedule('a', { enabled: false })
    expect(useSchedules.getState().schedules).toBeNull()
    setSchedules([schedule('a'), schedule('b')], false)
    patchSchedule('a', { enabled: false })
    expect(useSchedules.getState().schedules?.map((item) => item.enabled)).toEqual([false, true])
  })
})
