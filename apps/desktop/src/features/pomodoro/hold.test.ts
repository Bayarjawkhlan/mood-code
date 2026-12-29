import { describe, expect, it } from 'vitest'
import { RELEASED, holdProgress, turnHold } from './hold'

const HOLD_MS = 5_000

describe('hold', () => {
  it('fills while held and stops at full', () => {
    const held = turnHold(RELEASED, true, 1_000, HOLD_MS)
    expect(holdProgress(held, 3_500, HOLD_MS)).toBe(0.5)
    expect(holdProgress(held, 60_000, HOLD_MS)).toBe(1)
  })

  it('drains when let go, and goes on from what is left', () => {
    const held = turnHold(RELEASED, true, 0, HOLD_MS)
    const released = turnHold(held, false, 4_000, HOLD_MS)
    expect(holdProgress(released, 6_000, HOLD_MS)).toBeCloseTo(0.4)
    expect(holdProgress(released, 60_000, HOLD_MS)).toBe(0)
    const again = turnHold(released, true, 6_000, HOLD_MS)
    expect(holdProgress(again, 9_000, HOLD_MS)).toBeCloseTo(1)
  })

  it('ignores a second press while one is held', () => {
    const held = turnHold(RELEASED, true, 0, HOLD_MS)
    expect(turnHold(held, true, 1_000, HOLD_MS)).toBe(held)
  })
})
