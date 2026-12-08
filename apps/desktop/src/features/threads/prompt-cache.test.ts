import { describe, expect, it } from 'vitest'
import { PROMPT_CACHE_TTL_MS, cacheMsLeft, formatCacheCountdown } from './prompt-cache'

describe('cacheMsLeft', () => {
  it('starts at the full TTL when the turn just ended', () => {
    expect(cacheMsLeft(1000, 1000)).toBe(PROMPT_CACHE_TTL_MS)
  })

  it('counts down with the clock', () => {
    expect(cacheMsLeft(0, 90_000)).toBe(PROMPT_CACHE_TTL_MS - 90_000)
  })

  it('stops at zero once the cache expired', () => {
    expect(cacheMsLeft(0, PROMPT_CACHE_TTL_MS)).toBe(0)
    expect(cacheMsLeft(0, PROMPT_CACHE_TTL_MS * 10)).toBe(0)
  })

  it('never exceeds the TTL when the end is in the future', () => {
    expect(cacheMsLeft(10_000, 0)).toBe(PROMPT_CACHE_TTL_MS)
  })
})

describe('formatCacheCountdown', () => {
  it('formats minutes and padded seconds', () => {
    expect(formatCacheCountdown(PROMPT_CACHE_TTL_MS)).toBe('5:00')
    expect(formatCacheCountdown(65_000)).toBe('1:05')
  })

  it('rounds a partial second up', () => {
    expect(formatCacheCountdown(59_001)).toBe('1:00')
    expect(formatCacheCountdown(1)).toBe('0:01')
  })

  it('reads 0:00 at and below zero', () => {
    expect(formatCacheCountdown(0)).toBe('0:00')
    expect(formatCacheCountdown(-500)).toBe('0:00')
  })
})
