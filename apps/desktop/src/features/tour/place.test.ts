import { describe, expect, it } from 'vitest'
import { placeCard, shownBox } from './place'

const view = { width: 1200, height: 800 }
const card = { width: 320, height: 180 }

describe('placeCard', () => {
  it('sits right of a tall list', () => {
    expect(placeCard({ left: 8, top: 100, width: 260, height: 500 }, card, view)).toEqual({ left: 282, top: 100 })
  })

  it('sits under a button at the right edge, inside the window', () => {
    expect(placeCard({ left: 1140, top: 4, width: 56, height: 28 }, card, view)).toEqual({ left: 868, top: 46 })
  })

  it('goes left or above when there is no other room', () => {
    expect(placeCard({ left: 900, top: 700, width: 290, height: 90 }, card, view).left).toBe(566)
    expect(placeCard({ left: 10, top: 700, width: 1180, height: 90 }, card, view).top).toBe(506)
  })

  it('stays in the middle with nothing to point at, or no room beside it', () => {
    const middle = { left: 440, top: 310 }
    expect(placeCard(null, card, view)).toEqual(middle)
    expect(placeCard({ left: 0, top: 0, width: 1200, height: 800 }, card, view)).toEqual(middle)
  })
})

it('cuts a box off at the window', () => {
  expect(shownBox({ left: 0, top: 100, width: 200, height: 2000 }, view)).toEqual({
    left: 0,
    top: 96,
    width: 204,
    height: 704
  })
})
