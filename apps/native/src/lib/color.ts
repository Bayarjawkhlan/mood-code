const WHITE = '#FFFFFF'
const NEAR_BLACK = '#141417'

function channel(value: number) {
  const srgb = value / 255
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string) {
  const digits = hex.replace('#', '')
  const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits.slice(0, 6)
  const value = Number.parseInt(full, 16)
  if (Number.isNaN(value)) return 0
  return 0.2126 * channel((value >> 16) & 255) + 0.7152 * channel((value >> 8) & 255) + 0.0722 * channel(value & 255)
}

function contrast(a: number, b: number) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export function readableTextOn(background: string) {
  const fill = luminance(background)
  return contrast(fill, luminance(WHITE)) >= contrast(fill, luminance(NEAR_BLACK)) ? WHITE : NEAR_BLACK
}
