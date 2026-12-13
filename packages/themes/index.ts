import themes from './themes.json'

export type Scheme = 'light' | 'dark'

export type ThemeVariant = { scheme: Scheme; tokens: Readonly<Record<string, string>> }

export const THEME_VARIANTS: Readonly<Record<string, ThemeVariant>> = themes as Record<string, ThemeVariant>

// The desktop's themes paired into light and dark sides; ids are keys of THEME_VARIANTS. A family without a side
// leaves it to the app's own palette for that scheme.
export const THEME_FAMILIES = [
  { id: 'theme', label: 'Mood', light: 'mood-light', dark: 'theme' },
  { id: 'theme-darker', label: 'Mood Darker', light: 'mood-light', dark: 'theme-darker' },
  { id: 'github', label: 'GitHub', light: 'github-light-default', dark: 'github-dark-default' },
  { id: 'github-dimmed', label: 'GitHub Dimmed', light: 'github-light-default', dark: 'github-dark-dimmed' },
  {
    id: 'github-high-contrast',
    label: 'GitHub High Contrast',
    light: 'github-light-high-contrast',
    dark: 'github-dark-high-contrast'
  },
  { id: 'modern', label: 'Modern', light: 'light-modern', dark: 'dark-modern' },
  { id: 'monokai', label: 'Monokai', light: null, dark: 'monokai' },
  { id: 'ocean', label: 'Ocean', light: 'ocean-light', dark: 'ocean-dark' },
  { id: 'grove', label: 'Grove', light: 'grove-light', dark: 'grove-dark' },
  { id: 'iris', label: 'Iris', light: 'iris-light', dark: 'iris-dark' },
  { id: 'ember', label: 'Ember', light: 'ember-light', dark: 'ember-dark' }
] as const satisfies ReadonlyArray<{ id: string; label: string; light: string | null; dark: string | null }>

export type ThemeFamilyId = (typeof THEME_FAMILIES)[number]['id']

export const DEFAULT_THEME_FAMILY: ThemeFamilyId = 'theme'
