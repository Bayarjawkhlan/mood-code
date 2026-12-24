const BAR_COUNT = 13

const QUIET = 0.08

export const FLAT_BARS: ReadonlyArray<number> = Array.from({ length: BAR_COUNT }, () => QUIET)

// The newest level is in the middle and older ones move outwards, so a word runs through the pill to both sides.
export const nextBars = (bars: ReadonlyArray<number>, level: number): ReadonlyArray<number> => {
  const middle = Math.floor(BAR_COUNT / 2)
  const loud = Math.min(1, Math.max(QUIET, Math.sqrt(Math.max(0, level))))
  const half = [loud, ...bars.slice(middle, -1)]
  return [...half.slice(1).reverse(), ...half]
}
