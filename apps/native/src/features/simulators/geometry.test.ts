import { describe, expect, it } from 'vitest'

import { cornerOf, frameOf, placeAt, pointOf, swipeOn, tapOn } from './geometry'

const NOT_MOVED = { x: 0, y: 0 }
const PORTRAIT = { width: 506, height: 1100 }
const LANDSCAPE = { width: 1100, height: 506 }
const SPACE = { width: 402, height: 640 }

describe('frameOf', () => {
  it('fits and centres a picture, upright or turned', () => {
    const upright = frameOf(SPACE, PORTRAIT, 1, NOT_MOVED)
    expect(upright.height).toBeCloseTo(640)
    expect(upright.x).toBeCloseTo((402 - upright.width) / 2)
    const turned = frameOf(SPACE, LANDSCAPE, 1, NOT_MOVED)
    expect(turned.width).toBeCloseTo(402)
    expect(turned.y).toBeCloseTo((640 - turned.height) / 2)
  })

  it('moves only as far as something is hidden', () => {
    expect(frameOf(SPACE, PORTRAIT, 1, { x: 500, y: 500 })).toEqual(frameOf(SPACE, PORTRAIT, 1, NOT_MOVED))
    const right = frameOf(SPACE, LANDSCAPE, 2, { x: -9999, y: 0 })
    expect(right.x + right.width).toBeCloseTo(402)
    expect(frameOf(SPACE, LANDSCAPE, 2, { x: 9999, y: 0 }).x).toBeCloseTo(0)
  })
})

describe('places', () => {
  it('finds the same spot of the device in every size and rotation', () => {
    for (const picture of [PORTRAIT, LANDSCAPE])
      for (const space of [SPACE, { width: 820, height: 300 }])
        for (const zoom of [1, 2])
          for (const moved of [NOT_MOVED, { x: 60, y: -90 }]) {
            const frame = frameOf(space, picture, zoom, moved)
            const place = placeAt(frame, pointOf(frame, { x: 0.25, y: 0.9 }))
            expect(place.x).toBeCloseTo(0.25, 3)
            expect(place.y).toBeCloseTo(0.9, 3)
          }
  })

  it('takes no tap beside the picture', () => {
    const frame = { x: 50, y: 0, width: 300, height: 600 }
    expect(tapOn(frame, { x: 49, y: 300 })).toBeNull()
    expect(tapOn(frame, { x: 50, y: 600 })).toEqual({ x: 0, y: 1 })
  })

  it('keeps a swipe that starts or ends just beside it on its edge', () => {
    const frame = { x: 50, y: 0, width: 300, height: 600 }
    expect(swipeOn(frame, { x: 200, y: 615 }, { x: 200, y: -80 })).toEqual({
      from: { x: 0.5, y: 1 },
      to: { x: 0.5, y: 0 }
    })
    expect(swipeOn(frame, { x: 200, y: 700 }, { x: 200, y: 300 })).toBeNull()
  })
})

describe('cornerOf', () => {
  it('rounds a tall phone, not one with a Home button', () => {
    expect(cornerOf('phone', 'ios', PORTRAIT)).toBeGreaterThan(60)
    expect(cornerOf('phone', 'ios', LANDSCAPE)).toBe(cornerOf('phone', 'ios', PORTRAIT))
    expect(cornerOf('phone', 'ios', { width: 750, height: 1334 })).toBe(0)
  })
})
