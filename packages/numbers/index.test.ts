import { describe, expect, it } from 'vitest'
import { formatCompact, formatCompactDollars, formatDollars } from './index'

describe('formatCompact', () => {
  it('uses K, M, B and T at each boundary', () => {
    expect(formatCompact(0, 'en-US')).toBe('0')
    expect(formatCompact(950, 'en-US')).toBe('950')
    expect(formatCompact(999, 'en-US')).toBe('999')
    expect(formatCompact(1000, 'en-US')).toBe('1K')
    expect(formatCompact(1200, 'en-US')).toBe('1.2K')
    expect(formatCompact(261_000, 'en-US')).toBe('261K')
    expect(formatCompact(999_949, 'en-US')).toBe('999.9K')
    expect(formatCompact(999_950, 'en-US')).toBe('1M')
    expect(formatCompact(3_400_000, 'en-US')).toBe('3.4M')
    expect(formatCompact(10_900_000_000, 'en-US')).toBe('10.9B')
    expect(formatCompact(1_200_000_000_000, 'en-US')).toBe('1.2T')
    expect(formatCompact(4_500_000_000_000_000, 'en-US')).toBe('4,500T')
    expect(formatCompact(-1500, 'en-US')).toBe('-1.5K')
  })

  it('keeps the same units in every locale and follows its decimal separator', () => {
    expect(formatCompact(10_900_000_000, 'de-DE')).toBe('10,9B')
    expect(formatCompact(10_900_000_000, 'en-GB')).toBe('10.9B')
    expect(formatCompact(10_900_000_000, 'en-MN')).toBe('10.9B')
    expect(formatCompact(1_200_000, 'ja-JP')).toBe('1.2M')
    expect(formatCompact(950, 'de-DE')).toBe('950')
  })
})

describe('formatDollars', () => {
  it('always shows a leading $ and two decimals', () => {
    expect(formatDollars(4394.92, 'en-US')).toBe('$4,394.92')
    expect(formatDollars(4394.92, 'en-MN')).toBe('$4,394.92')
    expect(formatDollars(4394.92, 'en-CA')).toBe('$4,394.92')
    expect(formatDollars(4394.92, 'de-DE')).toBe('$4.394,92')
    expect(formatDollars(0, 'en-US')).toBe('$0.00')
    expect(formatDollars(0.004, 'en-US')).toBe('<$0.01')
    expect(formatDollars(-2.5, 'en-US')).toBe('-$2.50')
  })

  it('compacts axis values with the same units', () => {
    expect(formatCompactDollars(1250, 'en-US')).toBe('$1.3K')
    expect(formatCompactDollars(2.5, 'en-US')).toBe('$2.5')
    expect(formatCompactDollars(0.25, 'en-US')).toBe('$0.25')
    expect(formatCompactDollars(1250, 'de-DE')).toBe('$1,3K')
  })

  it('never puts a unit on a value that is not a number', () => {
    expect(formatCompact(Number.NaN, 'en-US')).toBe('NaN')
    expect(formatCompact(Number.POSITIVE_INFINITY, 'en-US')).toBe('∞')
  })
})
