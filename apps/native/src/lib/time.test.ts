import { setupI18n } from '@lingui/core'
import { describe, expect, test } from 'vitest'

import { elapsed, relativeTime, timeAgo, untilTime } from './time'

const NOW = Date.UTC(2026, 11, 8, 12)
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const i18n = setupI18n({ locale: 'en', messages: { en: {} } })
const t = i18n._.bind(i18n)

describe('relativeTime', () => {
  test('rounds down to the largest whole unit', () => {
    expect(relativeTime(t, NOW - 30_000, NOW)).toBe('now')
    expect(relativeTime(t, NOW - 59 * MINUTE, NOW)).toBe('59m')
    expect(relativeTime(t, NOW - 5 * HOUR, NOW)).toBe('5h')
    expect(relativeTime(t, NOW - 6 * DAY, NOW)).toBe('6d')
    expect(relativeTime(t, NOW - 20 * DAY, NOW)).toBe('2w')
    expect(relativeTime(t, NOW - 800 * DAY, NOW)).toBe('2y')
  })

  test('treats a time in the future as now', () => {
    expect(relativeTime(t, NOW + HOUR, NOW)).toBe('now')
  })
})

describe('timeAgo', () => {
  test('says just now under a minute, then the relative time with ago', () => {
    expect(timeAgo(t, NOW - 30_000, NOW)).toBe('just now')
    expect(timeAgo(t, NOW - 5 * HOUR, NOW)).toBe('5h ago')
  })
})

describe('untilTime', () => {
  test('rounds minutes up and hours and days to the nearest', () => {
    expect(untilTime(t, NOW - 1, NOW)).toBe('now')
    expect(untilTime(t, NOW + 61_000, NOW)).toBe('2m')
    expect(untilTime(t, NOW + 90 * MINUTE, NOW)).toBe('2h')
    expect(untilTime(t, NOW + 36 * HOUR, NOW)).toBe('2d')
  })
})

describe('elapsed', () => {
  test('shows seconds, then minutes and seconds, then hours and minutes', () => {
    expect(elapsed(t, NOW - 42_000, NOW)).toBe('42s')
    expect(elapsed(t, NOW - (3 * MINUTE + 5_000), NOW)).toBe('3m 5s')
    expect(elapsed(t, NOW - (2 * HOUR + 7 * MINUTE), NOW)).toBe('2h 7m')
    expect(elapsed(t, NOW + 5_000, NOW)).toBe('0s')
  })
})
