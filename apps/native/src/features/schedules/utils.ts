import { msg } from '@lingui/core/macro'
import type { ScheduleRunView, ScheduleView } from '@mood-code/protocol'

import type { Translate } from '@/locales/i18n'

export type ScheduleAction = 'runNow' | 'pause' | 'resume'

function isRunning(schedule: ScheduleView) {
  return schedule.lastRun?.status === 'running'
}

// Run now waits for the last run to end, as on the desktop; Pause and Resume follow the schedule's state.
export function scheduleActions(schedule: ScheduleView): { action: ScheduleAction; disabled: boolean }[] {
  return [
    { action: 'runNow', disabled: isRunning(schedule) },
    { action: schedule.enabled ? 'pause' : 'resume', disabled: false }
  ]
}

export function runDurationMs(run: ScheduleRunView, now: number) {
  return Math.max(0, (run.endedAt ?? now) - run.startedAt)
}

export function formatDuration(t: Translate, ms: number) {
  const total = Math.round(ms / 1000)
  if (total < 60) return t(msg`${total}s`)
  const minutes = Math.round(total / 60)
  if (minutes < 60) return t(msg`${minutes} min`)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return t(msg`${hours}h ${rest}m`)
}

export function runStatusText(t: Translate, run: ScheduleRunView) {
  if (run.status === 'running' && run.needsYou) return t(msg`Needs you`)
  switch (run.status) {
    case 'running':
      return t(msg`Running`)
    case 'done':
      return t(msg`Done`)
    case 'failed':
      return t(msg`Failed`)
    case 'stopped':
      return t(msg`Stopped`)
    case 'skipped':
      return t(msg`Skipped`)
  }
}

// A shown History is fetched again when this changes: a new run starts, or the newest one changes.
export function historyKey(schedule: ScheduleView) {
  return JSON.stringify([schedule.runCount, schedule.lastRun])
}
