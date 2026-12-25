import type { ServerSettingsView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { moveStep, presetProblem, riskOf, splitMinutes, withChange } from './changes'

const settingsWith = (whenSettled: string, deleteInactive = false): ServerSettingsView => ({
  access: 'autoEdits',
  defaultModel: null,
  accounts: [],
  toggles: [
    { key: 'worktreeDeleteInactive', value: deleteInactive },
    { key: 'coordinatorsApprove', value: false }
  ],
  agents: {
    numbers: [
      { key: 'worktreeSettledDays', value: 14, min: 0, max: 365 },
      { key: 'worktreeInactiveDays', value: 30, min: 1, max: 365 },
      { key: 'autoSettleDays', value: 3, min: 1, max: 30 }
    ],
    picks: [{ key: 'worktreeWhenSettled', value: whenSettled, options: ['keep', 'ask', 'remove'] }],
    fallback: { steps: [], addable: [], max: 8 },
    snooze: { presets: [], max: 8, maxMinutes: 43_200 },
    helpers: [{ role: 'jobReviews', providerId: null, model: null, choices: ['a'] }]
  }
})

describe('riskOf', () => {
  it('asks before worktrees are removed, and before they are removed sooner', () => {
    const keep = settingsWith('keep')
    const remove = settingsWith('remove')
    expect(riskOf(keep, { setting: 'pick', key: 'worktreeWhenSettled', value: 'remove' })).toBe('removesWorktrees')
    expect(riskOf(remove, { setting: 'pick', key: 'worktreeWhenSettled', value: 'keep' })).toBeNull()
    expect(riskOf(remove, { setting: 'number', key: 'worktreeSettledDays', value: 0 })).toBe('removesSooner')
    expect(riskOf(remove, { setting: 'number', key: 'worktreeSettledDays', value: 20 })).toBeNull()
    expect(riskOf(keep, { setting: 'number', key: 'worktreeSettledDays', value: 0 })).toBeNull()
  })

  it('counts the days of inactivity only while they delete something', () => {
    const change = { setting: 'number', key: 'worktreeInactiveDays', value: 2 } as const
    expect(riskOf(settingsWith('keep', true), change)).toBe('removesSooner')
    expect(riskOf(settingsWith('keep'), change)).toBeNull()
  })

  it('asks before worktrees are deleted by themselves, not when that ends', () => {
    const settings = settingsWith('keep')
    const change = (key: string, value: boolean) => ({ setting: 'toggle', key, value }) as const
    expect(riskOf(settings, change('worktreeDeleteInactive', true))).toBe('removesInactive')
    expect(riskOf(settings, change('worktreeDeleteMerged', true))).toBe('removesMerged')
    expect(riskOf(settings, change('worktreeDeleteMerged', false))).toBeNull()
    expect(riskOf(settings, change('worktreeDeleteWithThread', true))).toBeNull()
  })

  it('asks before agents may approve, not when that ends', () => {
    const settings = settingsWith('keep')
    expect(riskOf(settings, { setting: 'toggle', key: 'coordinatorsApprove', value: true })).toBe('agentsApprove')
    expect(riskOf(settings, { setting: 'toggle', key: 'coordinatorsApprove', value: false })).toBeNull()
    expect(riskOf(settings, { setting: 'number', key: 'autoSettleDays', value: 1 })).toBeNull()
  })
})

describe('withChange', () => {
  it('shows a number, a pick and a helper at once', () => {
    const settings = settingsWith('keep')
    const number = withChange(settings, { setting: 'number', key: 'autoSettleDays', value: 7 })
    expect(number.agents?.numbers.find(({ key }) => key === 'autoSettleDays')?.value).toBe(7)
    const helper = withChange(settings, { setting: 'helper', role: 'jobReviews', providerId: 'a', model: 'm' })
    expect(helper.agents?.helpers[0]).toMatchObject({ providerId: 'a', model: 'm', choices: ['a'] })
  })
})

describe('moveStep', () => {
  const steps = ['a', 'b', 'c'].map((providerId) => ({ providerId, model: null }))
  const ids = (list: { providerId: string }[]) => list.map(({ providerId }) => providerId).join('')

  it('moves one place and stops at the ends', () => {
    expect(ids(moveStep(steps, 0, 1))).toBe('bac')
    expect(ids(moveStep(steps, 2, -1))).toBe('acb')
    expect(ids(moveStep(steps, 0, -1))).toBe('abc')
    expect(ids(moveStep(steps, 2, 1))).toBe('abc')
  })
})

describe('snooze options', () => {
  it('reads minutes in the largest unit that fits', () => {
    expect(splitMinutes(45)).toEqual({ amount: 45, unit: 'minutes' })
    expect(splitMinutes(180)).toEqual({ amount: 3, unit: 'hours' })
    expect(splitMinutes(2880)).toEqual({ amount: 2, unit: 'days' })
  })

  it('refuses an empty, a too long and a second equal one', () => {
    const others = [{ type: 'after', minutes: 60 } as const, { type: 'at', day: 'monday', time: '09:00' } as const]
    expect(presetProblem({ type: 'after', minutes: 0 }, others, 43_200)).toBe('empty')
    expect(presetProblem({ type: 'after', minutes: Number.NaN }, others, 43_200)).toBe('empty')
    expect(presetProblem({ type: 'after', minutes: 50_000 }, others, 43_200)).toBe('tooLong')
    expect(presetProblem({ type: 'after', minutes: 60 }, others, 43_200)).toBe('twice')
    expect(presetProblem({ type: 'at', day: 'monday', time: '10:00' }, others, 43_200)).toBeNull()
  })
})
