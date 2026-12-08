import { describe, expect, it } from 'vitest'
import type { UsageTotals } from '@/lib/ipc'
import {
  formatCompactCost,
  formatCost,
  formatShare,
  formatTokens,
  knownCost,
  niceTicks,
  processedTokens,
  totalCost
} from './format'

const totals = (cost: number, unpriced: number): UsageTotals => ({
  tokens: { input: 10, cacheWrite: 20, cacheWrite1h: 5, cacheRead: 30, output: 40 },
  cost: { input: cost, cacheWrite: 0, cacheRead: 0, output: 0, savings: 0 },
  unpriced,
  sessions: 1
})

describe('usage numbers', () => {
  it('formats cost in dollars for the language', () => {
    expect(formatCost(4512.53, 'en-US')).toBe('$4,512.53')
    expect(formatCost(4512.53, 'de-DE')).toBe('4.512,53 $')
    expect(formatCost(0, 'en-US')).toBe('$0.00')
    expect(formatCost(0.004, 'en-US')).toBe('<$0.01')
    expect(formatCompactCost(1250, 'en-US')).toBe('$1.3K')
    expect(formatCompactCost(2.5, 'en-US')).toBe('$2.5')
  })

  it('formats token counts compactly', () => {
    expect(formatTokens(11_100_000_000, 'en-US')).toBe('11.1B')
    expect(formatTokens(261_000, 'en-US')).toBe('261K')
    expect(formatTokens(950, 'en-US')).toBe('950')
    expect(formatTokens(11_100_000_000, 'de-DE')).toBe('11,1 Mrd.')
  })

  it('formats shares with a floor for tiny ones', () => {
    expect(formatShare(1, 4, 'en-US')).toBe('25%')
    expect(formatShare(1, 3, 'en-US')).toBe('33.3%')
    expect(formatShare(1, 5000, 'en-US')).toBe('<0.1%')
    expect(formatShare(4999, 5000, 'en-US')).toBe('>99.9%')
    expect(formatShare(10, 10, 'en-US')).toBe('100%')
    expect(formatShare(0, 10, 'en-US')).toBe('0%')
    expect(formatShare(5, 0, 'en-US')).toBe('0%')
    expect(formatShare(1, 3, 'de-DE')).toBe('33,3 %')
  })

  it('adds up processed tokens and cost', () => {
    expect(processedTokens(totals(0, 0).tokens)).toBe(100)
    expect(totalCost({ input: 1, cacheWrite: 2, cacheRead: 3, output: 4, savings: 99 })).toBe(10)
  })

  it('has no known cost only when nothing was priced', () => {
    expect(knownCost(totals(0, 100))).toBeNull()
    expect(knownCost(totals(1.5, 100))).toBe(1.5)
    expect(knownCost(totals(0, 0))).toBe(0)
  })

  it('rounds the axis up to a nice top', () => {
    expect(niceTicks(0)).toEqual([0])
    expect(niceTicks(87)).toEqual([0, 25, 50, 75, 100])
    expect(niceTicks(4512)).toEqual([0, 2000, 4000, 6000])
    expect(niceTicks(1)).toEqual([0, 0.25, 0.5, 0.75, 1])
  })
})
