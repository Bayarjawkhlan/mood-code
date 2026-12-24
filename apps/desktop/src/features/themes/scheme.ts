import { THEME_FAMILIES } from '@mood-code/themes'
import { useSettings } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import type { Scheme } from '@/lib/theme-map'
import { DEFAULT_THEMES } from './constants'
import type { SchemeChoice } from './types'
import { customThemes, isKnownTheme, themeScheme } from './utils'

type ThemeSettings = Pick<Settings, 'theme' | 'themeFollowsSystem' | 'themeOther' | 'userThemes' | 'pluginThemes'>

const schemeOf = (theme: string, settings: ThemeSettings) => themeScheme(theme, customThemes(settings))

// The theme for a scheme: the one in use, else the last one used in that scheme, else the other side of its family.
export const themeIn = (scheme: Scheme, settings: ThemeSettings): string => {
  const { theme, themeOther } = settings
  if (schemeOf(theme, settings) === scheme) return theme
  if (isKnownTheme(themeOther, customThemes(settings)) && schemeOf(themeOther, settings) === scheme) return themeOther
  const family = THEME_FAMILIES.find(({ light, dark }) => light === theme || dark === theme)
  return family?.[scheme] ?? DEFAULT_THEMES[scheme]
}

export const schemeChoice = (settings: ThemeSettings): SchemeChoice =>
  settings.themeFollowsSystem ? 'system' : schemeOf(settings.theme, settings)

export const schemePatch = (choice: SchemeChoice, settings: ThemeSettings, system: Scheme): Partial<Settings> => ({
  themeFollowsSystem: choice === 'system',
  theme: themeIn(choice === 'system' ? system : choice, settings)
})

// What has to follow a change of the settings. A theme picked against the system's scheme wins over following it.
export const afterThemeChange = (
  settings: ThemeSettings,
  previous: ThemeSettings,
  system: Scheme
): Partial<Settings> | null => {
  const patch: Partial<Settings> = {}
  if (settings.theme !== previous.theme) {
    const isKept = isKnownTheme(previous.theme, customThemes(settings))
    if (isKept && schemeOf(settings.theme, settings) !== schemeOf(previous.theme, settings))
      patch.themeOther = previous.theme
  }
  if (settings.themeFollowsSystem && schemeOf(settings.theme, settings) !== system) {
    if (!previous.themeFollowsSystem) patch.theme = themeIn(system, { ...settings, ...patch })
    else if (settings.theme !== previous.theme) patch.themeFollowsSystem = false
  }
  return Object.entries(patch).some(([key, value]) => settings[key as keyof ThemeSettings] !== value) ? patch : null
}

const darkSystem = () => window.matchMedia('(prefers-color-scheme: dark)')

const systemScheme = (): Scheme => (darkSystem().matches ? 'dark' : 'light')

export const chooseScheme = (choice: SchemeChoice) => {
  const { update, ...settings } = useSettings.getState()
  update(schemePatch(choice, settings, systemScheme()))
}

export const watchSystemScheme = () => {
  const follow = () => {
    const settings = useSettings.getState()
    if (settings.themeFollowsSystem) settings.update({ theme: themeIn(systemScheme(), settings) })
  }
  useSettings.subscribe((state, previous) => {
    const patch = afterThemeChange(state, previous, systemScheme())
    if (patch) state.update(patch)
  })
  darkSystem().addEventListener('change', follow)
  follow()
}
