import type { UsageCost, UsageTokens, UsageTotals } from '@/lib/ipc'

const SMALLEST_COST = 0.01
const SMALLEST_SHARE = 0.001

export const processedTokens = (tokens: UsageTokens) =>
  tokens.input + tokens.cacheWrite + tokens.cacheRead + tokens.output

export const totalCost = (cost: UsageCost) => cost.input + cost.cacheWrite + cost.cacheRead + cost.output

// Null when none of the tokens has a price, which shows as "—".
export const knownCost = (totals: UsageTotals) => {
  const cost = totalCost(totals.cost)
  return cost === 0 && totals.unpriced > 0 ? null : cost
}

export const formatCost = (value: number, locale: string) => {
  const format = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })
  return value > 0 && value < SMALLEST_COST ? `<${format.format(SMALLEST_COST)}` : format.format(value)
}

export const formatCompactCost = (value: number, locale: string) =>
  new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: value < 10 ? 2 : 1
  }).format(value)

export const formatTokens = (value: number, locale: string) =>
  new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value)

export const formatShare = (part: number, whole: number, locale: string) => {
  const format = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  const share = whole > 0 ? part / whole : 0
  if (share > 0 && share < SMALLEST_SHARE) return `<${format.format(SMALLEST_SHARE)}`
  if (share < 1 && share > 1 - SMALLEST_SHARE) return `>${format.format(1 - SMALLEST_SHARE)}`
  return format.format(share)
}

// A round top for a chart's axis (1, 2, 2.5 or 5 times a power of ten) and its evenly spaced ticks.
export const niceTicks = (max: number, count = 4) => {
  if (max <= 0) return [0]
  const rough = max / count
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor * power >= rough) ?? 10) * power
  const top = Math.ceil(max / step) * step
  return Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step)
}
