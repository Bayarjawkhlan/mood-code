import { msg } from '@lingui/core/macro'

export const REPEAT_KINDS = [
  { id: 'manual', label: msg`Manual` },
  { id: 'minutes', label: msg`Every few minutes` },
  { id: 'hourly', label: msg`Hourly` },
  { id: 'daily', label: msg`Daily` },
  { id: 'weekdays', label: msg`Weekdays` },
  { id: 'weekly', label: msg`Weekly` },
  { id: 'monthly', label: msg`Monthly` },
  { id: 'custom', label: msg`Custom` }
] as const

// The cron day of week: 0 is Sunday.
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const

export const DEFAULT_TIME = { hour: 8, minute: 0 }

export const DEFAULT_CRON = '0 9 * * 1-5'

export const DEFAULT_EVERY_MINUTES = 15

export const MIN_EVERY_MINUTES = 5

export const MAX_EVERY_MINUTES = 1440

export const TRIGGER_KINDS = [
  { id: 'schedule', label: msg`On a schedule` },
  { id: 'once', label: msg`Once` },
  { id: 'github', label: msg`GitHub` },
  { id: 'webCall', label: msg`Web call` },
  { id: 'after', label: msg`After another automation` }
] as const

export const MAX_TRIGGERS = 10

export const MAX_REPOS = 20

export const MAX_FILTERS = 10

export const AUTOMATION_EVENTS = [
  { id: 'ciFailed', label: msg`CI failed` },
  { id: 'ciPassed', label: msg`CI passed` },
  { id: 'pullRequestOpened', label: msg`Pull request opened` },
  { id: 'pullRequestReady', label: msg`Pull request ready for review` },
  { id: 'pullRequestMerged', label: msg`Pull request merged` },
  { id: 'pullRequestClosed', label: msg`Pull request closed without merging` },
  { id: 'reviewRequested', label: msg`Review requested from you` },
  { id: 'issueOpened', label: msg`Issue opened` },
  { id: 'issueLabeled', label: msg`Issue labeled` },
  { id: 'releasePublished', label: msg`Release published` }
] as const

export const FILTER_FIELDS = [
  { id: 'author', label: msg`Author` },
  { id: 'title', label: msg`Title` },
  { id: 'baseBranch', label: msg`Base branch` },
  { id: 'headBranch', label: msg`Head branch` },
  { id: 'label', label: msg`Label` },
  { id: 'draft', label: msg`Draft` }
] as const

export const FILTER_OPS = [
  { id: 'is', label: msg`is` },
  { id: 'isNot', label: msg`is not` },
  { id: 'contains', label: msg`contains` },
  { id: 'startsWith', label: msg`starts with` }
] as const

export const AFTER_OUTCOMES = [
  { id: 'finished', label: msg`When it finishes` },
  { id: 'succeeded', label: msg`Only if it succeeded` },
  { id: 'failed', label: msg`Only if it failed` }
] as const

export const VARIABLES = [
  { id: 'event.title', label: msg`Title of what started the run` },
  { id: 'event.url', label: msg`Its link` },
  { id: 'event.text', label: msg`Its text, or the text of a web call` },
  { id: 'date', label: msg`Today’s date` },
  { id: 'check.output', label: msg`What the check command printed` },
  { id: 'last.result', label: msg`The last run’s result` }
] as const

export const CI_VARIABLE = { id: 'run.log', label: msg`The end of the failed log` } as const

export const DEFAULT_CHECK_SECS = 60

export const MAX_CHECK_SECS = 600

export const CHECK_SECS: ReadonlyArray<number> = [10, 30, 60, 120, 300, 600]

export const MISSED_HOURS: ReadonlyArray<number> = [1, 2, 4, 8, 12, 24]

export const MISSED_HOURS_MAX = 168

// Minutes.
export const TIME_LIMITS: ReadonlyArray<number> = [5, 10, 15, 30, 60, 120, 240, 360]

export const MIN_TIME_LIMIT = 5

export const MAX_TIME_LIMIT = 360

export const RETRY_DELAYS_MS: ReadonlyArray<number> = [60_000, 5 * 60_000, 15 * 60_000]

export const MAX_RETRIES = 3

// The limits over all automations together.
export const RUNS_PER_HOUR = 60

export const MAX_SCHEDULES = 100

export const MAX_QUEUED_TIMES = 1

export const MAX_QUEUED_EVENTS = 20

// Sub-thread results and the queue start another turn right after one ends, so a run counts as over a little later.
export const SETTLE_DELAY_MS = 1_500

// How often waiting runs, retries and time limits are looked at.
export const PULSE_MS = 5_000

export const RESULT_MAX_CHARS = 600

export const STATS_DAYS = 30

export const SCHEDULE_SORTS = [
  { id: 'next', label: msg`Next run` },
  { id: 'name', label: msg`Name` },
  { id: 'result', label: msg`Last result` }
] as const

export const OUTCOME_FILTERS = [
  { id: 'all', label: msg`Every result` },
  { id: 'going', label: msg`Running or waiting` },
  { id: 'succeeded', label: msg`Succeeded` },
  { id: 'failed', label: msg`Failed or timed out` },
  { id: 'stopped', label: msg`Stopped` },
  { id: 'skipped', label: msg`Skipped` }
] as const

export const HISTORY_DAYS: ReadonlyArray<number> = [1, 7, 30]

// Rows drawn at once on the History page; more come on request.
export const HISTORY_PAGE = 200

export const EXPORT_VERSION = 1

export const TEMPLATE_GROUPS = [
  { id: 'health', label: msg`Code health` },
  { id: 'pulls', label: msg`Pull requests and CI` },
  { id: 'releases', label: msg`Releases` },
  { id: 'planning', label: msg`Planning` },
  { id: 'personal', label: msg`Personal` }
] as const

// The night hours in which a sleeping Mac is likely; used only for the hint about Keep awake.
export const NIGHT = { from: 22, to: 7 }

export const PREVIEW_COUNT = 3

export const PREVIEW_REFRESH_MS = 60_000

export const TRANSCRIPT_LIMIT = 40_000

export const HISTORY_LIMIT = 500

export const SYNC_DELAY_MS = 50

// With "refuse", an unanswered approval in a run is denied after this long, so the run ends.
export const APPROVAL_TIMEOUT_MS = 10 * 60_000

export const DRAFT_FILE = 'INSTRUCTIONS.draft.md'

export const SCHEDULE_TABS = [
  { id: 'detail', label: msg`Detail` },
  { id: 'history', label: msg`History` }
] as const

export const MIN_SCHEDULE_CARD_WIDTH = 320

export const MIN_RUN_CARD_WIDTH = 400

export const DEFAULT_RUN_CARD_WIDTH = 520

export const RECENT_RUNS = 5

export const RECENT_RUNS_DETAIL = 14
