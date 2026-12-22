import { describe, expect, it } from 'vitest'
import { DEFAULT_THREAD_TREE, parseThreadTree } from './options'

describe('parseThreadTree', () => {
  it('keeps saved choices', () => {
    const saved = { threadGrouping: 'never', worktreeWhenSettled: 'remove' }
    expect(parseThreadTree(saved)).toEqual(saved)
  })

  it('falls back on missing and unknown values', () => {
    expect(parseThreadTree({})).toEqual(DEFAULT_THREAD_TREE)
    expect(parseThreadTree({ threadGrouping: 'sometimes', worktreeWhenSettled: true })).toEqual(DEFAULT_THREAD_TREE)
  })
})
