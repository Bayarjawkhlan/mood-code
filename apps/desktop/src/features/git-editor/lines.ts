import type { Hunk } from '@/features/editor/merge'

export type Lines = ReadonlyArray<string>

// From 0: lines of the last commit and lines on screen.
export type Picked = { old: ReadonlySet<number>; shown: ReadonlySet<number> }

export type LineRange = { from: number; to: number }

export const linesOf = (text: string): Lines => text.split('\n')

// Where a line that is the same on both sides is on the other one.
const matching = (hunks: ReadonlyArray<Hunk>, side: 'a' | 'b') => (line: number) => {
  let shift = 0
  for (const { fromA, toA, fromB, toB } of hunks) {
    const [from, to, otherTo] = side === 'a' ? [fromA, toA, toB] : [fromB, toB, toA]
    if (line < from) break
    if (line < to) return null
    shift = otherTo - to
  }
  return line + shift
}

const span = (from: number, to: number) => Array.from({ length: to - from }, (_, at) => from + at)

export const pickHunks = (hunks: ReadonlyArray<Hunk>): Picked => ({
  old: new Set(hunks.flatMap(({ fromA, toA }) => span(fromA, toA))),
  shown: new Set(hunks.flatMap(({ fromB, toB }) => span(fromB, toB)))
})

// Only what is selected. Lines changed one by one go together with their old or new version; removed lines, which are
// nowhere on screen, are in a selection that holds the lines on both sides of them.
export const pickLines = (
  hunks: ReadonlyArray<Hunk>,
  side: keyof Picked,
  ranges: ReadonlyArray<LineRange>,
  lineCount: number
): Picked => {
  const picked = { old: new Set<number>(), shown: new Set<number>() }
  const other = side === 'old' ? 'shown' : 'old'
  for (const { fromA, toA, fromB, toB } of hunks) {
    const [own, far] =
      side === 'old' ? [[fromA, toA] as const, [fromB, toB] as const] : [[fromB, toB] as const, [fromA, toA] as const]
    const [from, to] = own
    if (from === to) {
      const isAround = ranges.some(
        (range) => (range.from < from || from === 0) && (range.to > to || (to === lineCount && range.to === lineCount))
      )
      if (isAround) for (const line of span(...far)) picked[other].add(line)
      continue
    }
    const chosen = span(from, to).filter((line) => ranges.some((range) => range.from <= line && line < range.to))
    for (const line of chosen) picked[side].add(line)
    const isPaired = to - from === far[1] - far[0]
    if (chosen.length === to - from) for (const line of span(...far)) picked[other].add(line)
    else if (isPaired) for (const line of chosen) picked[other].add(far[0] + line - from)
  }
  return picked
}

export const isPickEmpty = ({ old, shown }: Picked) => old.size === 0 && shown.size === 0

// The line of the last commit a line on screen still is.
export const committedLine = (hunks: ReadonlyArray<Hunk>) => matching(hunks, 'b')

// The lines of the last commit behind a selection, for its history. Changed lines count with what they were.
export const committedRange = (hunks: ReadonlyArray<Hunk>, { from, to }: LineRange): LineRange | null => {
  const toCommitted = committedLine(hunks)
  const lines: Array<number> = []
  for (let line = from; line < to; line++) {
    const before = toCommitted(line)
    if (before !== null) lines.push(before)
  }
  for (const { fromA, toA, fromB, toB } of hunks)
    if (fromA < toA && fromB < to && from < Math.max(toB, fromB + 1)) lines.push(fromA, toA - 1)
  if (lines.length === 0) return null
  return { from: Math.min(...lines), to: Math.max(...lines) + 1 }
}
