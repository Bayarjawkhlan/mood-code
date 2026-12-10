const UNITS = [
  { size: 1e12, suffix: 'T' },
  { size: 1e9, suffix: 'B' },
  { size: 1e6, suffix: 'M' },
  { size: 1e3, suffix: 'K' }
] as const

const SMALLEST_CENT = 0.01

const unsignedCompact = (value: number, locale: string, maximumFractionDigits: number) => {
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits })
  const step = 10 ** maximumFractionDigits
  if (!Number.isFinite(value)) return format.format(value)
  for (const [index, unit] of UNITS.entries()) {
    if (value < unit.size) continue
    const scaled = Math.round((value / unit.size) * step) / step
    // 999,950 rounds to 1000K, which reads as the next unit up.
    const larger = index > 0 ? UNITS[index - 1] : undefined
    if (scaled >= 1000 && larger) return `${format.format(value / larger.size)}${larger.suffix}`
    return `${format.format(scaled)}${unit.suffix}`
  }
  return format.format(value)
}

// Intl's compact notation spells units per locale ("Mrd.", "bn"); counts here always use K, M, B and T.
export const formatCompact = (value: number, locale: string, maximumFractionDigits = 1) =>
  `${value < 0 ? '-' : ''}${unsignedCompact(Math.abs(value), locale, maximumFractionDigits)}`

// Never Intl's currency style: it prints USD as "US$" or "$ US" in many locales.
export const formatDollars = (value: number, locale: string) => {
  const format = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (value > 0 && value < SMALLEST_CENT) return `<$${format.format(SMALLEST_CENT)}`
  return `${value < 0 ? '-' : ''}$${format.format(Math.abs(value))}`
}

export const formatCompactDollars = (value: number, locale: string) => {
  const magnitude = Math.abs(value)
  return `${value < 0 ? '-' : ''}$${unsignedCompact(magnitude, locale, magnitude < 10 ? 2 : 1)}`
}
