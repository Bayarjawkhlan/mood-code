import { describe, expect, it } from 'vitest'

import { needsCheck } from './utils'

const MINUTE = 60_000
const NOON = 1_000 * MINUTE

describe('needsCheck', () => {
  it('asks when nothing has passed yet', () => {
    expect(needsCheck('fiveMinutes', null, NOON)).toBe(true)
  })

  it('counts a pass for five minutes, in the app or in the background', () => {
    expect(needsCheck('fiveMinutes', NOON, NOON)).toBe(false)
    expect(needsCheck('fiveMinutes', NOON, NOON + 5 * MINUTE - 1)).toBe(false)
    expect(needsCheck('fiveMinutes', NOON, NOON + 5 * MINUTE)).toBe(true)
  })

  it('asks again when the clock was set back', () => {
    expect(needsCheck('fiveMinutes', NOON, NOON - 1)).toBe(true)
  })

  it('asks every time or never when set so', () => {
    expect(needsCheck('always', NOON, NOON)).toBe(true)
    expect(needsCheck('never', null, NOON)).toBe(false)
  })
})
