export const NO_PROJECT = 'none'

// One Dark syntax hues from the app theme; avatars without an image pick one by name.
export const AVATAR_HUES = ['#61afef', '#d55fde', '#89ca78', '#e5c07b', '#ef596f', '#2bbac5', '#d19a66'] as const

export const SNOOZE_OPTIONS = [
  { label: '1 hour', ms: 60 * 60 * 1000 },
  { label: '3 hours', ms: 3 * 60 * 60 * 1000 },
  { label: 'Tomorrow', ms: 24 * 60 * 60 * 1000 },
  { label: 'Next week', ms: 7 * 24 * 60 * 60 * 1000 }
] as const

export const PROJECT_SHORTCUT_COUNT = 9
