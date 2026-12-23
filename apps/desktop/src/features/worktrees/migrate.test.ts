import { describe, expect, it } from 'vitest'
import { migrateSettledRule, migrateWorktreeSettings, startsInWorktree } from './migrate'

describe('migrateWorktreeSettings', () => {
  it('moves cleanup switches left at the old default to the new one', () => {
    const migrated = migrateWorktreeSettings(
      { worktreeDeleteWithThread: false, worktreeDeleteMerged: false, worktreeDeleteInactive: false, theme: 'x' },
      5
    )
    expect(migrated).toEqual({ worktreeDeleteInactive: false, theme: 'x' })
  })

  it('keeps switches already on and every other setting', () => {
    const settings = { worktreeDeleteWithThread: true, worktreeInactiveDays: 12 }
    expect(migrateWorktreeSettings(settings, 5)).toEqual(settings)
  })

  it('leaves version 6 states alone, so a switch turned off since stays off', () => {
    const settings = { worktreeDeleteWithThread: false, worktreeDeleteMerged: false }
    expect(migrateWorktreeSettings(settings, 6)).toBe(settings)
  })

  it('passes through settings that are not an object', () => {
    expect(migrateWorktreeSettings(undefined, 3)).toBeUndefined()
  })
})

describe('startsInWorktree', () => {
  it('starts in a worktree unless the project opted out', () => {
    expect(startsInWorktree({})).toBe(true)
    expect(startsInWorktree({ worktreeByDefault: true })).toBe(true)
    expect(startsInWorktree({ worktreeByDefault: false })).toBe(false)
  })

  it('keeps the current checkout for a project that runs on an environment', () => {
    expect(startsInWorktree({ lastRunsOn: 'env-1' })).toBe(false)
  })
})

describe('migrateSettledRule', () => {
  it('turns the ask of a state from before the days into the standard, and keeps a later one', () => {
    expect(migrateSettledRule({ worktreeWhenSettled: 'ask', theme: 'x' })).toEqual({ theme: 'x' })
    for (const chosen of [
      { worktreeWhenSettled: 'ask', worktreeSettledDays: 14 },
      { worktreeWhenSettled: 'keep' },
      { theme: 'x' }
    ])
      expect(migrateSettledRule(chosen)).toBe(chosen)
    expect(migrateSettledRule(undefined)).toBeUndefined()
  })
})
