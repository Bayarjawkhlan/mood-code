export const NO_PROJECT = 'none'

// One Dark syntax hues from the app theme; avatars without an image pick one by name.
export const AVATAR_HUES = ['#61afef', '#d55fde', '#89ca78', '#e5c07b', '#ef596f', '#2bbac5', '#d19a66'] as const

export const SNOOZE_OPTIONS = [
  { id: 'hour', label: 'For 1 hour' },
  { id: 'threeHours', label: 'For 3 hours' },
  { id: 'tomorrow', label: 'Until tomorrow, 9:00' },
  { id: 'monday', label: 'Until Monday, 9:00' }
] as const

export const PROJECT_SHORTCUT_COUNT = 9
