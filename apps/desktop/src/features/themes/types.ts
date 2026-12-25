import type { Scheme } from '@/lib/theme-map'
import type { SCHEME_OPTIONS, THEME_SORTS } from './constants'

export type UserTheme = {
  // `user-` and eight hex digits; never a built-in id.
  id: string
  label: string
  scheme: Scheme
  // Token name (`--background`) to `#rrggbb` or `#rrggbbaa`.
  tokens: Record<string, string>
  // Where it came from, for people: "Open VSX: enkia.tokyo-night 1.1.2", "Based on Ocean Dark".
  origin: string | null
  // The Open VSX extension id; installing it again replaces these themes.
  collection: string | null
}

export type ThemeDraft = Omit<UserTheme, 'id'>

export type PackageThemes = { drafts: Array<ThemeDraft>; failures: Array<string> }

export type SchemeChoice = (typeof SCHEME_OPTIONS)[number]['id']

export type ThemeSortId = (typeof THEME_SORTS)[number]['id']

export type ThemeEditorTarget = { mode: 'create'; base: string } | { mode: 'edit'; id: string }
