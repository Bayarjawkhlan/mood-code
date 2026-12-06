export const REPEAT_KINDS = [
  { id: 'manual', label: 'Manual' },
  { id: 'hourly', label: 'Hourly' },
  { id: 'daily', label: 'Daily' },
  { id: 'weekdays', label: 'Weekdays' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'custom', label: 'Custom' }
] as const

// Index is the cron day of week: 0 is Sunday.
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

export const DEFAULT_TIME = { hour: 8, minute: 0 }

export const DEFAULT_CRON = '0 9 * * 1-5'

export const PREVIEW_COUNT = 3

export const PREVIEW_REFRESH_MS = 60_000

export const TRANSCRIPT_LIMIT = 40_000

export const HISTORY_LIMIT = 200

export const SYNC_DELAY_MS = 50

// An unanswered approval in a run is denied after this long, so the run ends and later firings are not skipped.
export const APPROVAL_TIMEOUT_MS = 10 * 60_000

export const IMPROVE_PROMPT = 'Propose changes to the instructions from this run.'

export const PROPOSAL_RULE =
  'Write the complete proposed instructions to INSTRUCTIONS.proposed.md and leave INSTRUCTIONS.md unchanged; I will apply or discard the proposal.'
