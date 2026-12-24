import type { MessageDescriptor } from '@lingui/core'
import { plural, t } from '@lingui/core/macro'
import type { RingState } from '@/components/status-ring'
import { WEEKDAY_DAY, formatClock, formatDate, formatDateTime } from '@/lib/dates'
import { formattingLocale, translate } from '@/lib/i18n'
import type { AutomationWhen, AutomationWorkspace, EventFilter, Repeat, RuleKind } from '@/lib/ipc'
import { AUTOMATION_EVENTS, FILTER_FIELDS, FILTER_OPS } from './constants'
import { isCompleted } from './engine'
import type { RunTrigger, Schedule, ScheduleRun } from './types'

export const formatNumber = (value: number) =>
  new Intl.NumberFormat(formattingLocale(), { notation: 'compact', maximumFractionDigits: 1 }).format(value)

export const durationLabel = (seconds: number) => {
  if (seconds < 60) return plural(seconds, { one: '# second', other: '# seconds' })
  if (seconds < 3_600) return plural(Math.round(seconds / 60), { one: '# minute', other: '# minutes' })
  return plural(Math.round(seconds / 360) / 10, { one: '# hour', other: '# hours' })
}

const labelOf = <T extends string>(list: ReadonlyArray<{ id: T; label: MessageDescriptor }>, id: T) => {
  const found = list.find((item) => item.id === id)
  return found ? translate(found.label) : id
}

const clockLabel = (hour: number, minute: number) => formatClock(new Date(2000, 0, 1, hour, minute))

// 2023-01-01 was a Sunday, so cron day N of that week is 2023-01-(1 + N).
export const weekdayName = (day: number, weekday: 'long' | 'short' = 'long') =>
  formatDate(new Date(2023, 0, 1 + day), { weekday })

// The week starts on Monday here, as in the day picker.
const weekOrder = (day: number) => (day + 6) % 7

const weekdayList = (days: ReadonlyArray<number>) => {
  const sorted = [...days].sort((a, b) => weekOrder(a) - weekOrder(b))
  return sorted.map((day) => weekdayName(day, sorted.length > 2 ? 'short' : 'long')).join(', ')
}

export const repeatLabel = (repeat: Repeat) => {
  switch (repeat.type) {
    case 'manual':
      return t`Manual`
    case 'minutes': {
      const { every } = repeat
      return t`Every ${every} minutes`
    }
    case 'hourly': {
      const minute = String(repeat.minute).padStart(2, '0')
      return t`Hourly at :${minute}`
    }
    case 'daily': {
      const time = clockLabel(repeat.hour, repeat.minute)
      return t`Daily at ${time}`
    }
    case 'weekdays': {
      const time = clockLabel(repeat.hour, repeat.minute)
      return t`Weekdays at ${time}`
    }
    case 'weekly': {
      const time = clockLabel(repeat.hour, repeat.minute)
      const days = weekdayList(repeat.weekdays)
      return t`${days} at ${time}`
    }
    case 'monthly': {
      const time = clockLabel(repeat.hour, repeat.minute)
      const { day } = repeat
      return t`Monthly on day ${day} at ${time}`
    }
    case 'custom': {
      const cron = repeat.cron
      return t`Custom (${cron})`
    }
  }
}

export const eventLabel = (event: string) => {
  const found = AUTOMATION_EVENTS.find((item) => item.id === event)
  return found ? translate(found.label) : event
}

export const filterLabel = (filter: EventFilter) => {
  if (filter.field === 'draft')
    return (filter.value === 'true') === (filter.op === 'is') ? t`is a draft` : t`is not a draft`
  const field = labelOf(FILTER_FIELDS, filter.field)
  const op = labelOf(FILTER_OPS, filter.op)
  const value = filter.value
  return `${field} ${op} ${value}`
}

type Named = ReadonlyArray<Pick<Schedule, 'id' | 'name'>>

export const whenLabel = (when: AutomationWhen, schedules: Named) => {
  switch (when.type) {
    case 'schedule':
      return repeatLabel(when.repeat)
    case 'once': {
      const time = formatDateTime(when.at)
      return t`Once, ${time}`
    }
    case 'github': {
      const event = eventLabel(when.event)
      const repos = when.repos.join(', ')
      return repos === '' ? event : t`${event} · ${repos}`
    }
    case 'webCall':
      return t`Web call`
    case 'after': {
      const name = schedules.find((schedule) => schedule.id === when.scheduleId)?.name ?? t`a deleted automation`
      switch (when.outcome) {
        case 'finished':
          return t`After ${name}`
        case 'succeeded':
          return t`After ${name} succeeded`
        case 'failed':
          return t`After ${name} failed`
      }
    }
  }
}

const triggersLabel = (schedule: Pick<Schedule, 'triggers'>, schedules: Named) => {
  const [first] = schedule.triggers
  if (!first) return t`Manual`
  const label = whenLabel(first.when, schedules)
  const more = schedule.triggers.length - 1
  return more === 0 ? label : t`${label} and ${more} more`
}

export const scheduleStatusLabel = (schedule: Schedule, schedules: Named) => {
  if (isCompleted(schedule.triggers)) return t`Completed`
  if (!schedule.enabled) return t`Paused`
  return triggersLabel(schedule, schedules)
}

const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0)

export const formatWhen = (time: number, now: number) => {
  const clock = formatClock(time)
  const days = Math.round((startOfDay(time) - startOfDay(now)) / 86_400_000)
  if (days === 0) return t`today at ${clock}`
  if (days === 1) return t`tomorrow at ${clock}`
  if (days === -1) return t`yesterday at ${clock}`
  const date = formatDate(time, WEEKDAY_DAY)
  return t`${date} at ${clock}`
}

export const timeZoneName = () => Intl.DateTimeFormat().resolvedOptions().timeZone

export const runRing = (run: Pick<ScheduleRun, 'status'>, needsYou: boolean): RingState => {
  switch (run.status) {
    case 'running':
      return needsYou ? 'needsYou' : 'working'
    case 'done':
      return 'doneUnread'
    case 'failed':
    case 'timedOut':
      return 'failed'
    case 'stopped':
      return 'idle'
    case 'queued':
    case 'skipped':
      return 'snoozed'
  }
}

export const runStatusLabel = (
  run: Pick<ScheduleRun, 'status' | 'reason'> & { retryAt?: number | null },
  needsYou: boolean
) => {
  switch (run.status) {
    case 'running':
      return needsYou ? t`Needs you` : t`Running`
    case 'queued': {
      if (run.retryAt == null) return t`Waiting`
      const time = formatClock(run.retryAt)
      return t`Tries again at ${time}`
    }
    case 'done':
      return t`Succeeded`
    case 'failed':
      return t`Failed`
    case 'timedOut':
      return t`Timed out`
    case 'stopped':
      return t`Stopped`
    case 'skipped': {
      const reason = run.reason ?? t`still running`
      return t`Skipped (${reason})`
    }
  }
}

export const runTriggerLabel = (trigger: RunTrigger) => {
  switch (trigger.kind) {
    case 'manual':
      return t`Run by you`
    case 'test':
      return t`Test run`
    case 'again':
      return t`Run again`
    case 'schedule':
      return t`Schedule`
    case 'once':
      return t`Once`
    case 'github':
      return t`GitHub`
    case 'webCall':
      return t`Web call`
    case 'after':
      return t`After another automation`
  }
}

export const ruleLabel = (rule: RuleKind) => {
  switch (rule.type) {
    case 'command':
      return t`Run exactly this command`
    case 'commandPrefix': {
      const { prefix } = rule
      return t`Run plain ${prefix} commands, without unusual options`
    }
    case 'files':
      return t`Change files in the run’s folder`
  }
}

export const triesLabel = (count: number) => plural(count, { one: '# try', other: '# tries' })

export const templateWhenLabel = (triggers: ReadonlyArray<AutomationWhen>) =>
  triggers
    .map((when) =>
      when.type === 'schedule' ? repeatLabel(when.repeat) : when.type === 'github' ? eventLabel(when.event) : ''
    )
    .filter(Boolean)
    .join(' · ')

export const templateWhereLabel = (workspace: AutomationWorkspace) =>
  ({
    none: t`Without a project`,
    checkout: t`In the project’s own folder`,
    worktree: t`In a new worktree per run`
  })[workspace]
