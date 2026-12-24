import '@/lib/page-stub'
import { beforeAll, describe, expect, it } from 'vitest'
import { THEME_FAMILIES } from '@mood-code/themes'
import { THEMES } from '@/features/settings/constants'
import { DEFAULT_SETTINGS, useSettings } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { afterThemeChange, applySharedSettings, schemeChoice, schemePatch, themeIn, watchSystemScheme } from './scheme'
import { deleteTheme } from './utils'

const settings = (patch: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...patch })

const mine = { id: 'user-1', label: 'Mine', scheme: 'light' as const, tokens: {}, origin: null, collection: null }

describe('the theme for a scheme', () => {
  it('has a family for every built-in theme, with sides that exist', () => {
    const ids = THEMES.map((theme) => theme.id)
    const sides = THEME_FAMILIES.flatMap(({ light, dark }) => [light, dark]).filter((id) => id !== null)
    expect(sides.filter((id) => !ids.some((known) => known === id))).toEqual([])
    expect(ids.filter((id) => !sides.some((side) => side === id))).toEqual([])
  })

  it('stays, then takes the last one used there, then the other side of the family', () => {
    expect(themeIn('dark', settings({ theme: 'ocean-dark', themeOther: 'monokai' }))).toBe('ocean-dark')
    expect(themeIn('light', settings({ theme: 'ocean-dark', themeOther: 'iris-light' }))).toBe('iris-light')
    expect(themeIn('light', settings({ theme: 'ocean-dark' }))).toBe('ocean-light')
    expect(themeIn('light', settings({ theme: 'monokai' }))).toBe('mood-light')
    expect(themeIn('dark', settings({ theme: 'user-1', userThemes: [mine] }))).toBe('theme')
  })

  it('does not go back to a theme that was deleted', () => {
    expect(themeIn('light', settings({ theme: 'ocean-dark', themeOther: 'user-1' }))).toBe('ocean-light')
  })
})

describe('light, dark or system', () => {
  it('reads as system only while it follows', () => {
    expect(schemeChoice(settings({}))).toBe('dark')
    expect(schemeChoice(settings({ theme: 'mood-light' }))).toBe('light')
    expect(schemeChoice(settings({ themeFollowsSystem: true }))).toBe('system')
  })

  it('takes the system’s side at once', () => {
    expect(schemePatch('system', settings({}), 'light')).toEqual({ themeFollowsSystem: true, theme: 'mood-light' })
    expect(schemePatch('dark', settings({ theme: 'mood-light', themeFollowsSystem: true }), 'light')).toEqual({
      themeFollowsSystem: false,
      theme: 'theme'
    })
  })
})

const change = (after: Settings, previous: Settings, system: 'light' | 'dark') =>
  afterThemeChange({ settings: after, previous, system })

describe('after a change of the theme', () => {
  const dark = settings({ theme: 'ocean-dark' })

  it('remembers the theme of the scheme that was left', () => {
    const light = settings({ theme: 'iris-light' })
    expect(change(light, dark, 'light')).toMatchObject({ theme: 'iris-light', themeOther: 'ocean-dark' })
    expect(change(settings({ theme: 'monokai' }), dark, 'dark')).toBeNull()
  })

  it('stops following the system when somebody picks against it', () => {
    const following = settings({ theme: 'ocean-dark', themeFollowsSystem: true })
    const picked = settings({ theme: 'iris-light', themeFollowsSystem: true })
    expect(change(picked, following, 'dark')).toEqual({
      theme: 'iris-light',
      themeOther: 'ocean-dark',
      themeFollowsSystem: false
    })
    const same = settings({ theme: 'monokai', themeFollowsSystem: true })
    expect(change(same, following, 'dark')).toBeNull()
  })

  it('puts the system’s side on when following arrives from a settings file', () => {
    expect(change(settings({ theme: 'ocean-dark', themeFollowsSystem: true }), dark, 'light')).toEqual({
      theme: 'ocean-light',
      themeOther: 'ocean-dark',
      themeFollowsSystem: true
    })
  })

  it('leaves the theme alone when the system changed and nothing else did', () => {
    const following = settings({ theme: 'ocean-dark', themeFollowsSystem: true })
    expect(change({ ...following, contrast: 'higher' }, following, 'light')).toBeNull()
  })
})

// The page stub's system is light.
describe('while following a light system', () => {
  beforeAll(() => void watchSystemScheme())

  const theme = () => {
    const { theme: shown, themeOther, themeFollowsSystem } = useSettings.getState()
    return { theme: shown, themeOther, themeFollowsSystem }
  }
  const start = () => {
    useSettings.setState(settings({ theme: 'user-1', userThemes: [mine], themeFollowsSystem: true }))
    useSettings.setState({ themeOther: 'ocean-dark' })
  }

  it('goes on after its theme was deleted, with the standard light one', () => {
    start()
    deleteTheme('user-1')
    expect(theme()).toEqual({ theme: 'mood-light', themeOther: 'ocean-dark', themeFollowsSystem: true })
  })

  it('does not take an older copy from another window for a pick', () => {
    start()
    applySharedSettings(settings({ ...useSettings.getState(), theme: 'ocean-dark', themeOther: 'user-1' }))
    expect(theme()).toEqual({ theme: 'user-1', themeOther: 'ocean-dark', themeFollowsSystem: true })
    useSettings.getState().update({ theme: 'monokai' })
    expect(theme()).toEqual({ theme: 'monokai', themeOther: 'user-1', themeFollowsSystem: false })
  })
})
