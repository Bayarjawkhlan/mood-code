// src-tauri/src/window.rs creates this element before first paint when a user theme is saved.
export const USER_THEMES_STYLE_ID = 'user-themes'

export const DRAFT_STYLE_ID = 'theme-draft'

export const DRAFT_THEME_ID = 'theme-draft'

export const POPULAR_THEME_SEARCHES = ['Dracula', 'Catppuccin', 'Nord', 'Tokyo Night'] as const

export const THEME_SORTS = [
  { id: 'downloadCount', label: 'Most downloaded' },
  { id: 'relevance', label: 'Relevance' },
  { id: 'averageRating', label: 'Rating' },
  { id: 'timestamp', label: 'Newest' }
] as const

// One label per gap-separated group of TOKENS in src/lib/theme-map.ts.
export const TOKEN_GROUP_LABELS = ['Interface', 'Code and editor', 'Git status', 'Terminal'] as const

export const MAX_THEME_LABEL = 60

export const SEARCH_DEBOUNCE_MS = 350
