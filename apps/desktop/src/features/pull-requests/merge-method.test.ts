import { expect, it } from 'vitest'
import { startMethod } from './merge-method'

it('starts on the picked or last method when the repository allows it', () => {
  const all = ['squash', 'merge', 'rebase'] as const
  expect(startMethod(all, 'last', '')).toBe('squash')
  expect(startMethod(all, 'last', 'rebase')).toBe('rebase')
  expect(startMethod(all, 'merge', 'rebase')).toBe('merge')
  expect(startMethod(['merge', 'rebase'], 'squash', 'rebase')).toBe('merge')
  expect(startMethod(['merge'], 'last', 'nonsense')).toBe('merge')
  expect(startMethod([], 'last', '')).toBe('squash')
})
