import { expect, it } from 'vitest'
import { hydratePages, pagesSnapshot, usePages } from './store'

it('keeps which pages are folded, and drops what is not a choice', () => {
  hydratePages({ folds: { '/a.html': true, '/b.html': 'yes' } })
  usePages.getState().setFolded('/c.html', false)
  expect(pagesSnapshot()).toEqual({ folds: { '/a.html': true, '/c.html': false } })
  hydratePages(undefined)
  expect(pagesSnapshot()).toEqual({ folds: {} })
})

it('forgets the oldest choices', () => {
  for (let index = 0; index < 305; index += 1) usePages.getState().setFolded(`/${index}.html`, true)
  const kept = Object.keys(usePages.getState().folds)
  expect([kept.length, kept[0]]).toEqual([300, '/5.html'])
})
