import { msg } from '@lingui/core/macro'

// src-tauri/src/window.rs creates this element before first paint when a user theme is saved.
export const USER_THEMES_STYLE_ID = 'user-themes'

export const DRAFT_STYLE_ID = 'theme-draft'

export const DRAFT_THEME_ID = 'theme-draft'

// Where a theme without another side goes when the scheme changes.
export const DEFAULT_THEMES = { dark: 'theme', light: 'mood-light' } as const

export const SCHEME_OPTIONS = [
  { id: 'light', label: msg`Light` },
  { id: 'dark', label: msg`Dark` },
  { id: 'system', label: msg`System` }
] as const

export const POPULAR_THEME_SEARCHES = ['Dracula', 'Catppuccin', 'Nord', 'Tokyo Night'] as const

export const THEME_SORTS = [
  { id: 'downloadCount', label: msg`Most downloaded` },
  { id: 'relevance', label: msg`Relevance` },
  { id: 'averageRating', label: msg`Rating` },
  { id: 'timestamp', label: msg`Newest` }
] as const

// One label per gap-separated group of TOKENS in src/lib/theme-map.ts.
export const TOKEN_GROUP_LABELS = [msg`Interface`, msg`Code and editor`, msg`Git status`, msg`Terminal`] as const

export const MAX_THEME_LABEL = 60

export const SEARCH_DEBOUNCE_MS = 350
