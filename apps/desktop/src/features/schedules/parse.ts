import type { ModelChoice } from '@/features/models/types'
import { defaultInstanceId, parseChoice } from '@/features/models/utils'
import type { Thread } from '@/features/workspace/types'
import type { AfterRun, AutomationWhen, EventFilter, Missed, Repeat } from '@/lib/ipc'
import { isRecord, numberOr, oneOf, stringOr } from '@/lib/parse'
import type { Json } from '@/lib/parse'
import {
  AFTER_OUTCOMES,
  AUTOMATION_EVENTS,
  CHECK_SECS,
  DEFAULT_CHECK_SECS,
  FILTER_FIELDS,
  FILTER_OPS,
  MAX_CHECK_SECS,
  MAX_RETRIES,
  MAX_TIME_LIMIT,
  MIN_TIME_LIMIT,
  MISSED_HOURS_MAX,
  TRIGGER_KINDS
} from './constants'
import type { AutomationTrigger, FailedTry, RunStatus, RunTrigger, Schedule, ScheduleRun } from './types'

const isWhole = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max

// Null for a corrupt repeat, which pauses the automation instead of turning it into a silent manual one.
export const parseRepeat = (raw: unknown): Repeat | null => {
  if (!isRecord(raw)) return null
  const { hour, minute } = raw
  const isClock = isWhole(hour, 0, 23) && isWhole(minute, 0, 59)
  switch (raw.type) {
    case 'minutes':
      return isWhole(raw.every, 5, 1440) ? { type: 'minutes', every: raw.every } : null
    case 'hourly':
      return isWhole(minute, 0, 59) ? { type: 'hourly', minute } : null
    case 'daily':
    case 'weekdays':
      return isClock ? { type: raw.type, hour, minute } : null
    case 'weekly': {
      // Before version 8 it ran on one `weekday`.
      const days = Array.isArray(raw.weekdays) ? raw.weekdays : [raw.weekday]
      const weekdays = days.filter((day): day is number => isWhole(day, 0, 6))
      return isClock && weekdays.length > 0 && weekdays.length === days.length
        ? { type: 'weekly', weekdays, hour, minute }
        : null
    }
    case 'monthly':
      return isClock && isWhole(raw.day, 1, 31) ? { type: 'monthly', day: raw.day, hour, minute } : null
    case 'custom':
      return typeof raw.cron === 'string' ? { type: 'custom', cron: raw.cron } : null
    case 'manual':
      return { type: 'manual' }
    default:
      return null
  }
}

const parseFilter = (raw: unknown): EventFilter | null => {
  if (!isRecord(raw) || typeof raw.value !== 'string') return null
  const field = FILTER_FIELDS.find((item) => item.id === raw.field)?.id
  const op = FILTER_OPS.find((item) => item.id === raw.op)?.id
  return field && op ? { field, op, value: raw.value } : null
}

export const parseWhen = (raw: unknown): AutomationWhen | null => {
  if (!isRecord(raw)) return null
  switch (raw.type) {
    case 'schedule': {
      const repeat = parseRepeat(raw.repeat)
      return repeat && repeat.type !== 'manual' ? { type: 'schedule', repeat } : null
    }
    case 'once':
      return typeof raw.at === 'number' && Number.isFinite(raw.at) ? { type: 'once', at: raw.at } : null
    case 'github': {
      const event = AUTOMATION_EVENTS.find((item) => item.id === raw.event)?.id
      const repos = Array.isArray(raw.repos) ? raw.repos.filter((repo) => typeof repo === 'string') : []
      const rawFilters = Array.isArray(raw.filters) ? raw.filters : []
      const filters = rawFilters.map(parseFilter).filter((filter) => filter !== null)
      // A filter that cannot be read would let more events through than its owner chose.
      if (!event || repos.length === 0 || filters.length !== rawFilters.length) return null
      return { type: 'github', event, repos, filters }
    }
    case 'webCall':
      return { type: 'webCall' }
    case 'after': {
      const outcome = AFTER_OUTCOMES.find((item) => item.id === raw.outcome)?.id
      return typeof raw.scheduleId === 'string' && outcome
        ? { type: 'after', scheduleId: raw.scheduleId, outcome }
        : null
    }
    default:
      return null
  }
}

type ParsedTriggers = { triggers: Array<AutomationTrigger>; isBroken: boolean }

const parseTriggers = (raw: Json, createdAt: number): ParsedTriggers => {
  if (Array.isArray(raw.triggers)) {
    const triggers = raw.triggers.flatMap((entry): Array<AutomationTrigger> => {
      const when = isRecord(entry) ? parseWhen(entry.when) : null
      if (!isRecord(entry) || typeof entry.id !== 'string' || !when) return []
      return [{ id: entry.id, anchorAt: numberOr(entry.anchorAt, createdAt), when }]
    })
    return { triggers, isBroken: triggers.length !== raw.triggers.length }
  }
  // Version 7 and before: one `repeat` with its `anchorAt` beside it.
  const repeat = parseRepeat(raw.repeat)
  if (!repeat) return { triggers: [], isBroken: true }
  if (repeat.type === 'manual') return { triggers: [], isBroken: false }
  const id = typeof raw.id === 'string' ? `${raw.id}-1` : '1'
  return {
    triggers: [{ id, anchorAt: numberOr(raw.anchorAt, createdAt), when: { type: 'schedule', repeat } }],
    isBroken: false
  }
}

const FALLBACK_CHOICE: ModelChoice = {
  instanceId: defaultInstanceId('claude'),
  model: null,
  effort: null,
  fast: false,
  ultracode: false,
  access: 'auto'
}

const RUN_STATUSES: ReadonlyArray<RunStatus> = ['queued', 'running', 'done', 'failed', 'stopped', 'skipped', 'timedOut']

const RUN_TRIGGER_KINDS = ['manual', 'test', 'again', ...TRIGGER_KINDS.map((kind) => kind.id)] as const

// Runs from before version 8 do not say what started them; all but the ones by hand came from the schedule.
const parseRunTrigger = (raw: unknown): RunTrigger => {
  if (!isRecord(raw)) return { kind: 'schedule', triggerId: null, detail: null, url: null }
  return {
    kind: oneOf(raw.kind, RUN_TRIGGER_KINDS, 'schedule'),
    triggerId: stringOr(raw.triggerId, null),
    detail: stringOr(raw.detail, null),
    url: stringOr(raw.url, null)
  }
}

const parseAfter = (raw: unknown): AfterRun | null =>
  isRecord(raw) && typeof raw.name === 'string' && typeof raw.outcome === 'string'
    ? { name: raw.name, outcome: raw.outcome, result: stringOr(raw.result, null) }
    : null

const parseFailedTry = (raw: unknown): Array<FailedTry> =>
  isRecord(raw)
    ? [
        {
          threadId: stringOr(raw.threadId, null),
          endedAt: numberOr(raw.endedAt, 0),
          reason: stringOr(raw.reason, null)
        }
      ]
    : []

const parsePullRequest = (raw: unknown) =>
  isRecord(raw) && typeof raw.number === 'number' && typeof raw.url === 'string'
    ? { number: raw.number, url: raw.url }
    : null

// A turn cannot outlive the app, so a run saved as running ends the way its thread was restored. One that waits for
// a usage limit's reset goes on, and so does a queued one.
const restoredStatus = (saved: RunStatus, thread: Thread | undefined): RunStatus => {
  if (saved !== 'running') return saved
  if (thread?.limit?.resumeAt != null) return 'running'
  return thread?.lastTurnStatus ?? 'stopped'
}

const parseRun = (raw: unknown, threads: ReadonlyMap<string, Thread>): ScheduleRun | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  const threadId = stringOr(raw.threadId, null)
  const startedAt = numberOr(raw.startedAt, Date.now())
  const saved = oneOf(raw.status, RUN_STATUSES, 'failed')
  const thread = threadId ? threads.get(threadId) : undefined
  const status = restoredStatus(saved, thread)
  const wasCut = saved === 'running' && status !== 'running'
  return {
    id: raw.id,
    threadId,
    dueAt: numberOr(raw.dueAt, startedAt),
    startedAt,
    endedAt: numberOr(raw.endedAt, wasCut ? (thread?.lastTurnEndedAt ?? startedAt) : null),
    status,
    late: raw.late === true,
    reason: stringOr(raw.reason, null),
    environmentId: stringOr(raw.environmentId, null),
    trigger: parseRunTrigger(raw.trigger),
    eventId: stringOr(raw.eventId, null),
    after: parseAfter(raw.after),
    failedTries: Array.isArray(raw.failedTries) ? raw.failedTries.flatMap(parseFailedTry) : [],
    retryAt: numberOr(raw.retryAt, null),
    result: stringOr(raw.result, null),
    tokens: numberOr(raw.tokens, null),
    costUsd: numberOr(raw.costUsd, null),
    files: numberOr(raw.files, null),
    branch: stringOr(raw.branch, null),
    pullRequest: parsePullRequest(raw.pullRequest)
  }
}

const parseMissed = (raw: unknown): Missed => {
  if (!isRecord(raw)) return { type: 'run' }
  if (raw.type === 'skip') return { type: 'skip' }
  if (raw.type === 'within' && isWhole(raw.hours, 1, MISSED_HOURS_MAX)) return { type: 'within', hours: raw.hours }
  return { type: 'run' }
}

const parseCheck = (raw: unknown) => {
  if (!isRecord(raw) || typeof raw.command !== 'string' || raw.command.trim() === '') return null
  const timeoutSecs = isWhole(raw.timeoutSecs, CHECK_SECS[0] ?? 1, MAX_CHECK_SECS)
    ? raw.timeoutSecs
    : DEFAULT_CHECK_SECS
  return { command: raw.command, timeoutSecs }
}

// One with an unreadable agent choice or trigger is kept but paused, and says so, so the owner can fix it.
export const parseSchedule = (raw: unknown, threads: ReadonlyMap<string, Thread>, broken: string): Schedule | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null
  const choice = parseChoice(raw.choice)
  const createdAt = numberOr(raw.createdAt, Date.now())
  const { triggers, isBroken } = parseTriggers(raw, createdAt)
  const folder = typeof raw.folder === 'string' && raw.folder.startsWith('/') ? raw.folder : null
  const workspace = folder === null ? 'none' : raw.workspace === 'worktree' ? 'worktree' : 'checkout'
  const isReadable = choice !== null && !isBroken
  return {
    id: raw.id,
    name: raw.name,
    description: stringOr(raw.description, ''),
    folder,
    workspace,
    runsOn: stringOr(raw.runsOn, null),
    choice: choice ?? FALLBACK_CHOICE,
    triggers,
    enabled: raw.enabled === true && isReadable,
    problem: isReadable ? stringOr(raw.problem, null) : broken,
    missed: parseMissed(raw.missed),
    overlap: oneOf(raw.overlap, ['skip', 'wait', 'parallel'], 'skip'),
    check: parseCheck(raw.check),
    retries: isWhole(raw.retries, 0, MAX_RETRIES) ? raw.retries : 0,
    timeLimitMinutes: isWhole(raw.timeLimitMinutes, MIN_TIME_LIMIT, MAX_TIME_LIMIT) ? raw.timeLimitMinutes : null,
    session: oneOf(raw.session, ['fresh', 'continue'], 'fresh'),
    ifAsked: oneOf(raw.ifAsked, ['wait', 'refuse'], 'refuse'),
    // Every run told the owner before there was a choice, so one from then keeps doing it.
    tell: oneOf(raw.tell, ['every', 'problems', 'never'], 'every'),
    suggestImprovements: raw.suggestImprovements === true,
    improveThreadId:
      typeof raw.improveThreadId === 'string' && threads.has(raw.improveThreadId) ? raw.improveThreadId : null,
    unread: raw.unread === true,
    createdAt,
    history: Array.isArray(raw.history)
      ? raw.history.map((run) => parseRun(run, threads)).filter((run) => run !== null)
      : []
  }
}
