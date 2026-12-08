import { describe, expect, test } from 'vitest'

import { elapsed, relativeTime, untilTime } from './time'

const NOW = Date.UTC(2026, 11, 8, 12)
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

describe('relativeTime', () => {
  test('rounds down to the largest whole unit', () => {
    expect(relativeTime(NOW - 30_000, NOW)).toBe('now')
    expect(relativeTime(NOW - 59 * MINUTE, NOW)).toBe('59m')
    expect(relativeTime(NOW - 5 * HOUR, NOW)).toBe('5h')
    expect(relativeTime(NOW - 6 * DAY, NOW)).toBe('6d')
    expect(relativeTime(NOW - 20 * DAY, NOW)).toBe('2w')
    expect(relativeTime(NOW - 800 * DAY, NOW)).toBe('2y')
  })

  test('treats a time in the future as now', () => {
    expect(relativeTime(NOW + HOUR, NOW)).toBe('now')
  })
})

describe('untilTime', () => {
  test('rounds minutes up and hours and days to the nearest', () => {
    expect(untilTime(NOW - 1, NOW)).toBe('now')
    expect(untilTime(NOW + 61_000, NOW)).toBe('2m')
    expect(untilTime(NOW + 90 * MINUTE, NOW)).toBe('2h')
    expect(untilTime(NOW + 36 * HOUR, NOW)).toBe('2d')
  })
})

describe('elapsed', () => {
  test('shows seconds, then minutes and seconds, then hours and minutes', () => {
    expect(elapsed(NOW - 42_000, NOW)).toBe('42s')
    expect(elapsed(NOW - (3 * MINUTE + 5_000), NOW)).toBe('3m 5s')
    expect(elapsed(NOW - (2 * HOUR + 7 * MINUTE), NOW)).toBe('2h 7m')
    expect(elapsed(NOW + 5_000, NOW)).toBe('0s')
  })
})
