import '@/lib/page-stub'
import { describe, expect, it } from 'vitest'
import { THEME_FAMILIES } from '@mood-code/themes'
import { THEMES } from '@/features/settings/constants'
import { DEFAULT_SETTINGS } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { afterThemeChange, schemeChoice, schemePatch, themeIn } from './scheme'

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

describe('after a change of the theme', () => {
  const dark = settings({ theme: 'ocean-dark' })

  it('remembers the theme of the scheme that was left', () => {
    const light = settings({ theme: 'iris-light' })
    expect(afterThemeChange(light, dark, 'light')).toEqual({ themeOther: 'ocean-dark' })
    expect(afterThemeChange(settings({ theme: 'monokai' }), dark, 'dark')).toBeNull()
  })

  it('stops following the system when somebody picks against it', () => {
    const following = settings({ theme: 'ocean-dark', themeFollowsSystem: true })
    const picked = settings({ theme: 'iris-light', themeFollowsSystem: true })
    expect(afterThemeChange(picked, following, 'dark')).toEqual({ themeOther: 'ocean-dark', themeFollowsSystem: false })
    const same = settings({ theme: 'monokai', themeFollowsSystem: true })
    expect(afterThemeChange(same, following, 'dark')).toBeNull()
  })

  it('puts the system’s side on when following arrives from a settings file', () => {
    expect(afterThemeChange(settings({ theme: 'ocean-dark', themeFollowsSystem: true }), dark, 'light')).toEqual({
      theme: 'ocean-light'
    })
  })

  it('leaves the theme alone when the system changed and nothing else did', () => {
    const following = settings({ theme: 'ocean-dark', themeFollowsSystem: true })
    expect(afterThemeChange({ ...following, contrast: 'higher' } as Settings, following, 'light')).toBeNull()
  })
})
