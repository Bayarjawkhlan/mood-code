import { describe, expect, it } from 'vitest'
import { FLAT_BARS, nextBars } from './pill-bars'

describe('nextBars', () => {
  it('starts a sound in the middle and moves it to both sides', () => {
    const first = nextBars(FLAT_BARS, 1)
    expect(first).toHaveLength(FLAT_BARS.length)
    expect(first.indexOf(1)).toBe(6)
    const second = nextBars(first, 0)
    expect(second.map((bar) => bar === 1)).toEqual(FLAT_BARS.map((_, index) => index === 5 || index === 7))
    expect(FLAT_BARS.reduce((bars) => nextBars(bars, 0), first)).toEqual(FLAT_BARS)
  })

  it('keeps every bar inside the pill', () => {
    for (const level of [-1, 0, 0.2, 7]) {
      for (const bar of nextBars(FLAT_BARS, level)) {
        expect(bar).toBeGreaterThan(0)
        expect(bar).toBeLessThanOrEqual(1)
      }
    }
  })
})
