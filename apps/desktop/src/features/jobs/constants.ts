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
  plan: msg({ message: 'Plan', context: 'Job stage' }),
  build: msg({ message: 'Build', context: 'Job stage' }),
  check: msg({ message: 'Check', context: 'Job stage' }),
  review: msg({ message: 'Review', context: 'Job stage' }),
  fix: msg({ message: 'Fix', context: 'Job stage' })
} as const

export const JOB_KINDS = ['research', 'small', 'code'] as const

export const TRACKERS = ['linear'] as const

export const KIND_SETTERS = ['guess', 'agent', 'user', 'files'] as const

export const KIND_LABELS = {
  research: msg({ message: 'Research', context: 'Job kind' }),
  small: msg({ message: 'Small change', context: 'Job kind' }),
  code: msg({ message: 'Code', context: 'Job kind' })
} as const

export const KIND_HINTS = {
  research: msg`Its agent works in the project folder, can only read, and hands in a report. No check and no review.`,
  small: msg`At most 50 changed lines in 3 files, and nothing risky. Mood Code runs your check, and nobody reviews it.`,
  code: msg`Its agent works in a worktree. Mood Code runs your check, and a fresh agent reviews the change.`
} as const

// Above one of these a change is Code. The risk rules allow far more, but they were made for a change that was reviewed.
export const SMALL_CHANGE = { lines: 50, files: 3 } as const

const RECIPE = {
  planAsks: false,
  splits: false,
  instructions: '',
  reviewer: null
} as const

export const BUILT_IN_RECIPES = [
  // Its stages are those of Code; `recipeOf` gives a job the ones of its kind.
  { ...RECIPE, id: 'auto', name: 'Auto', stages: ['build', 'check', 'review', 'fix'] },
  { ...RECIPE, id: 'quick', name: 'Quick', stages: ['build'] },
  {
    ...RECIPE,
    id: 'standard',
    name: 'Standard',
    stages: ['build', 'check', 'review', 'fix']
  },
  {
    ...RECIPE,
    id: 'factory',
    name: 'Factory',
    stages: ['plan', 'build', 'check', 'review', 'fix'],
    splits: true
  }
] as const

export const RECIPE_LABELS = {
  auto: msg({ message: 'Auto', context: 'Job recipe' }),
  quick: msg`Quick`,
  standard: msg`Standard`,
  factory: msg`Factory`
} as const

export const RECIPE_HINTS = {
  auto: msg`Follows the kind of the job. Research ends in a report, a small change is checked, and code is checked and reviewed.`,
  quick: msg`The agent builds it and hands it in. Nothing else looks at it.`,
  standard: msg`The agent builds it, Mood Code runs your check, and another agent reviews the change.`,
  factory: msg`The agent plans first and may split the work over sub-threads. Then check and review.`
} as const

// For a project whose check has no command yet.
export const RECIPE_HINTS_WITHOUT_CHECK = {
  ...RECIPE_HINTS,
  auto: msg`Follows the kind of the job. Research ends in a report, a small change goes straight to you, and code is reviewed.`,
  standard: msg`The agent builds it, and another agent reviews the change.`,
  factory: msg`The agent plans first and may split the work over sub-threads. Then another agent reviews the change.`
} as const

export const DEFAULT_RECIPE = 'auto'

// For a job whose own recipe was deleted, and for jobs saved before Auto was there.
export const FALLBACK_RECIPE = 'standard'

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
  'moved',
  'planned',
  'planApproved',
  'planReturned',
  'checkPassed',
  'checkFailed',
  'reviewPassed',
  'reviewChanges',
  'reviewFailed',
  'sentBack',
  'tookAsIs',
  'tookIn',
  'landed',
  'landStopped',
  'landUndone',
  'filesPutBack',
  'hitLimit',
  'stopped',
  'reopened',
  'finished',
  'closed',
  'threadDeleted'
] as const

export const LAND_MODES = ['ask', 'collect', 'lowRisk'] as const

export const BOARD_LAYOUTS = ['board', 'list'] as const

export const MAX_JOBS = 2000

export const MAX_EVENTS = 200

export const MAX_CHECKS = 50

export const MAX_TITLE_CHARS = 160

export const MAX_WAVE = 999

export const MAX_PASTED_JOBS = 100

export const LIMIT_RANGE = { min: 1, max: 10 } as const

export const DEFAULT_LIMITS = { total: 3, perProject: 2 } as const

export const CHECKS_AT_ONCE = { min: 1, max: 6, usual: 2 } as const

// How often a job goes back to its agent by itself before it needs the user.
export const MAX_FIXES = 2

// The check runs again when files changed while it ran. This also ends a check that takes the app down each time.
export const MAX_CHECK_RUNS = 4

// Its agent resolves a conflict with other work once by itself.
export const MAX_MERGE_FIXES = 1

// A base that keeps moving, or files that keep changing, must not have a job checked for ever.
export const MAX_LAND_ROUNDS = 8

export const MERGE_SHOWN_MS = 24 * 60 * 60 * 1000

// By a rule, what stands in the way is looked at again after this long.
export const LAND_RETRY_MS = 60_000

export const NIGHT_MS = 12 * 60 * 60 * 1000

export const MAX_REVIEW_TRIES = 2

// A review of files that have changed since counts for nothing, so the next one starts, but not for ever.
export const MAX_REVIEW_READS = 3

export const REVIEW_LIMIT_MS = 30 * 60 * 1000

export const CHECK_MINUTES = { min: 1, max: 120, usual: 20 } as const

export const MAX_RECIPES = 30

export const MAX_INSTRUCTIONS_CHARS = 8000

export const MAX_TOUCHES = 60

// Mirrors MAX_CHARS in src-tauri/src/jobs/reports.rs.
export const MAX_REPORT_CHARS = 200_000

export const MAX_FINDINGS_CHARS = 60_000

// What agents may add to Pending: in one turn, and before the user has looked at any of it.
export const AGENT_JOBS_PER_TURN = 10

export const AGENT_JOBS_PENDING = 50

export const LIVE_CHANGES_MS = 30_000

// The only agents whose CLI can be started without any way to write.
export const READ_ONLY_AGENTS = ['claude', 'codex', 'ollama'] as const

const DEFAULT_TIME_LIMIT_MINUTES = 180

export const DEFAULT_JOB_LIMITS = { minutes: DEFAULT_TIME_LIMIT_MINUTES, tokens: null, costUsd: null } as const

export const USAGE_STOP = { min: 50, max: 100, step: 5, usual: 85 } as const

// How often the factory reads how much of an account is used.
export const USAGE_READ_MS = 5 * 60 * 1000

export const APPROVAL_WAIT_MS = 10_000

export const MISSED_AFTER_MS = 12 * 60 * 60 * 1000

export const KEEP_AWAKE_AHEAD_MS = 12 * 60 * 60 * 1000

export const LIMIT_RETRY_MS = 30 * 60 * 1000

// A turn that runs this long is past the first request, which is where a limit shows.
export const LIMIT_PROBE_MS = 3 * 60 * 1000

// An interrupt takes a moment to reach the agent; past this the turn is not stopping, and the board says so.
export const STOP_GRACE_MS = 20_000

export const PULSE_MS = 5_000

// Streamed replies change the threads many times a second.
export const REFRESH_MS = 120

export const FINISHED_PAGE_SIZE = 25
