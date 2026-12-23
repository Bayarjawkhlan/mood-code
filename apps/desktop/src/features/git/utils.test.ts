import '@/lib/page-stub'
import { describe, expect, it } from 'vitest'
import { changedFiles } from './utils'

describe('grouping the changed files', () => {
  it('leaves files with conflicts out, because staging one says it is solved', () => {
    const codes = ['UU', 'DU', 'AA', 'MM', '??', 'D ']
    const files = codes.map((code) => ({ path: code, code }))
    const { staged, unstaged } = changedFiles({ isRepo: true, problem: null, branch: 'main', files })
    expect(staged.map((file) => file.path)).toEqual(['MM', 'D '])
    expect(unstaged.map((file) => file.path)).toEqual(['MM', '??'])
  })
})
