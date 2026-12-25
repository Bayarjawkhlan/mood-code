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

type ThemeChange = {
  settings: ThemeSettings
  previous: ThemeSettings
  system: Scheme
  // Settings from another window can be older than the last change here.
  isShared?: boolean
}

// What has to follow a change of the settings. A theme picked against the system's scheme wins over following it.
export const afterThemeChange = ({
  settings,
  previous,
  system,
  isShared = false
}: ThemeChange): Partial<Settings> | null => {
  const isNew = settings.theme !== previous.theme
  const isAgainst = settings.themeFollowsSystem && schemeOf(settings.theme, settings) !== system
  const isKept = isKnownTheme(previous.theme, customThemes(settings))
  const isPicked = isAgainst && isNew && previous.themeFollowsSystem && isKept && !isShared
  const isWrong = isAgainst && !isPicked && (isNew || !previous.themeFollowsSystem)
  const theme = isWrong
    ? themeIn(system, isKept && schemeOf(previous.theme, settings) === system ? previous : settings)
    : settings.theme

  const wasOther = (id: string) =>
    isKnownTheme(id, customThemes(settings)) && schemeOf(id, settings) !== schemeOf(theme, settings)
  const themeOther = [previous.theme, settings.themeOther, settings.theme].find(wasOther) ?? settings.themeOther
  const patch = { theme, themeOther, themeFollowsSystem: settings.themeFollowsSystem && !isPicked }
  return theme === settings.theme && themeOther === settings.themeOther && !isPicked ? null : patch
}

const darkSystem = () => window.matchMedia('(prefers-color-scheme: dark)')

const systemScheme = (): Scheme => (darkSystem().matches ? 'dark' : 'light')

export const chooseScheme = (choice: SchemeChoice) => {
  const { update, ...settings } = useSettings.getState()
  update(schemePatch(choice, settings, systemScheme()))
}

let isShared = false

export const applySharedSettings = (settings: Settings) => {
  isShared = true
  try {
    useSettings.setState(settings)
  } finally {
    isShared = false
  }
}

// Answers whether the saved theme was the wrong one for the system's scheme.
export const watchSystemScheme = (): boolean => {
  let isPatching = false
  const follow = () => {
    const settings = useSettings.getState()
    if (settings.themeFollowsSystem) settings.update({ theme: themeIn(systemScheme(), settings) })
  }
  useSettings.subscribe((settings, previous) => {
    if (isPatching) return
    const patch = afterThemeChange({ settings, previous, system: systemScheme(), isShared })
    if (!patch) return
    isPatching = true
    settings.update(patch)
    isPatching = false
  })
  darkSystem().addEventListener('change', follow)
  const { theme } = useSettings.getState()
  follow()
  return useSettings.getState().theme !== theme
}
