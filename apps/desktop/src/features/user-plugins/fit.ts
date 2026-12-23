export const fitCount = (widths: ReadonlyArray<number>, available: number, menuWidth: number) => {
  const total = widths.reduce((sum, width) => sum + width, 0)
  if (total <= available + 0.5) return widths.length
  let used = menuWidth
  const next = widths.findIndex((width) => (used += width) > available + 0.5)
  return Math.max(0, next)
}
