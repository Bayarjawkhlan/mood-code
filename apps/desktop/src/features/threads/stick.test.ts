import { describe, expect, it } from 'vitest'
import { afterScroll } from './stick'

const CLIENT = 600
const place = (fromEnd: number, scrollHeight = 5000) => ({
  scrollTop: scrollHeight - CLIENT - fromEnd,
  scrollHeight,
  clientHeight: CLIENT
})
const jumpTo = (fromEnd: number) => ({ top: place(fromEnd).scrollTop, at: 0, restTop: null })

describe('following the end of a chat', () => {
  it('follows near the end when nothing jumped', () => {
    expect(afterScroll(null, place(0), 0).isStuck).toBe(true)
    expect(afterScroll(null, place(200), 0).isStuck).toBe(false)
  })

  it('does not follow while a jump leaves the end, however close it still is', () => {
    let jump: Parameters<typeof afterScroll>[0] = jumpTo(900)
    for (const [fromEnd, now] of [
      [2, 16],
      [40, 60],
      [79, 90],
      [500, 200],
      [900, 400]
    ] as const) {
      const next = afterScroll(jump, place(fromEnd), now)
      expect(next.isStuck).toBe(false)
      jump = next.jump
    }
    expect(jump?.restTop).toBe(place(900).scrollTop)
  })

  it('rests on a place close to the end, and follows again once scrolled further down', () => {
    const rested = afterScroll(jumpTo(40), place(40), 300)
    expect(rested.isStuck).toBe(false)
    expect(afterScroll(rested.jump, place(50), 400).isStuck).toBe(false)
    expect(afterScroll(rested.jump, place(0), 400)).toEqual({ jump: null, isStuck: true })
  })

  it('goes back to the plain rule once away from the end, or when a jump never arrives', () => {
    const rested = afterScroll(jumpTo(900), place(900), 300)
    expect(afterScroll(rested.jump, place(700), 500).jump).toBe(null)
    expect(afterScroll(jumpTo(900), place(0), 2000)).toEqual({ jump: null, isStuck: true })
  })
})
