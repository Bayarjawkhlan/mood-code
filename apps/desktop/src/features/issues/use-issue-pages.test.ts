import { expect, it } from 'vitest'
import { readyOf, withMore, withPage } from './use-issue-pages'

it('lists an issue once when it moved to a later page meanwhile', () => {
  const [a, b, c] = [{ url: 'a' }, { url: 'b' }, { url: 'c' }]
  expect(withMore([a, b], [{ url: 'b' }, c])).toEqual([a, b, c])
})

it('counts the issues that were left out over all pages', () => {
  const first = readyOf({ issues: [{ url: 'a' }], nextCursor: '2', leftOut: 1 }, 0)
  expect(first.leftOut).toBe(1)
  const all = withPage(first, { issues: [{ url: 'b' }], nextCursor: null, leftOut: 2 })
  expect([all.leftOut, all.issues.length, all.nextCursor]).toEqual([3, 2, null])
  // GitHub says nothing about it.
  expect(readyOf({ issues: [], nextCursor: null, total: 0 }, 0).leftOut).toBe(0)
})
