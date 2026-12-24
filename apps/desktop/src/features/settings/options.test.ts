import { describe, expect, it } from 'vitest'
import { DEFAULT_THREAD_TREE, parseThreadTree } from './options'

describe('parseThreadTree', () => {
  it('keeps saved choices', () => {
    const saved = { threadGrouping: 'never', worktreeWhenSettled: 'ask', worktreeSettledDays: 0 }
    expect(parseThreadTree(saved)).toEqual(saved)
  })

  it('falls back on missing and unknown values', () => {
    expect(parseThreadTree({})).toEqual(DEFAULT_THREAD_TREE)
    expect(parseThreadTree({ threadGrouping: 'sometimes', worktreeWhenSettled: true })).toEqual(DEFAULT_THREAD_TREE)
  })

  it('keeps the days after settling between 0 and 365', () => {
    const days = (worktreeSettledDays: unknown) => parseThreadTree({ worktreeSettledDays }).worktreeSettledDays
    expect([-3, 2.6, 900, '7', Number.NaN].map(days)).toEqual([0, 3, 365, 14, 14])
  })
})
