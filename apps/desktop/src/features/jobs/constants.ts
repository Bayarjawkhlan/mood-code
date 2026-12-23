import { msg } from '@lingui/core/macro'

export const JOB_COLUMNS = ['pending', 'waiting', 'implementing', 'done'] as const

export const COLUMN_LABELS = {
  pending: msg`Pending`,
  waiting: msg`Waiting`,
  implementing: msg`Implementing`,
  done: msg`Done`
} as const

export const STAGES = ['plan', 'build', 'check', 'review', 'fix'] as const

export const STAGE_LABELS = {
  plan: msg`Plan`,
  build: msg`Build`,
  check: msg`Check`,
  review: msg`Review`,
  fix: msg`Fix`
} as const

export const BUILT_IN_RECIPES = [
  { id: 'quick', stages: ['build'] },
  { id: 'standard', stages: ['build', 'check', 'review', 'fix'] },
  { id: 'factory', stages: ['plan', 'build', 'check', 'review', 'fix'] }
] as const

export const DEFAULT_RECIPE = 'standard'

export const JOB_EVENT_KINDS = [
  'created',
  'queued',
  'unqueued',
  'started',
  'startFailed',
  'paused',
  'wentOn',
  'interrupted',
  'askedHandIn',
  'handedIn',
  'stopped',
  'reopened',
  'finished',
  'closed',
  'threadDeleted'
] as const

export const BOARD_LAYOUTS = ['board', 'list'] as const

export const MAX_JOBS = 2000

export const MAX_EVENTS = 200

export const MAX_CHECKS = 50

export const MAX_TITLE_CHARS = 160

export const MAX_WAVE = 999

export const MAX_PASTED_JOBS = 100

export const LIMIT_RANGE = { min: 1, max: 10 } as const

export const DEFAULT_LIMITS = { total: 3, perProject: 2 } as const

export const DEFAULT_TIME_LIMIT_MINUTES = 180

export const APPROVAL_WAIT_MS = 10_000

export const MISSED_AFTER_MS = 12 * 60 * 60 * 1000

export const LIMIT_RETRY_MS = 30 * 60 * 1000

// A turn that runs this long is past the first request, which is where a limit shows.
export const LIMIT_PROBE_MS = 3 * 60 * 1000

// An interrupt takes a moment to reach the agent; past this the turn is not stopping, and the board says so.
export const STOP_GRACE_MS = 20_000

export const PULSE_MS = 5_000

// Streamed replies change the threads many times a second.
export const REFRESH_MS = 120

export const FINISHED_PAGE_SIZE = 25
