import { lineHunks } from '@/features/editor/merge'
import type { Hunk } from '@/features/editor/merge'

export type Lines = ReadonlyArray<string>

// From 0: lines of the last commit and lines on screen.
export type Picked = { old: ReadonlySet<number>; shown: ReadonlySet<number> }

export type LineRange = { from: number; to: number }

// `hunks` are the changes from `head` to `shown` the user saw. `index` is the same array as `head` when nothing is staged.
export type Texts = { head: Lines; index: Lines; shown: Lines; hunks: ReadonlyArray<Hunk> }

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

type Choice = { isTaken: (line: number) => boolean; isDropped: (line: number) => boolean }

// `from` with the chosen lines gone and the chosen lines of `to` in it. As many lines on both sides are taken for
// changed one by one, so each new line stands where its old one was; otherwise the new ones come after the old ones.
const composed = (from: Lines, to: Lines, hunks: ReadonlyArray<Hunk>, { isTaken, isDropped }: Choice) => {
  const result: Array<string> = []
  let copied = 0
  const keep = (line: number) => {
    if (!isDropped(line)) result.push(from[line] ?? '')
  }
  const take = (line: number) => {
    if (isTaken(line)) result.push(to[line] ?? '')
  }
  for (const { fromA, toA, fromB, toB } of hunks) {
    for (let line = copied; line < fromA; line++) result.push(from[line] ?? '')
    if (toA - fromA === toB - fromB) {
      for (let at = 0; at < toA - fromA; at++) {
        keep(fromA + at)
        take(fromB + at)
      }
    } else {
      for (let line = fromA; line < toA; line++) keep(line)
      for (let line = fromB; line < toB; line++) take(line)
    }
    copied = toA
  }
  for (let line = copied; line < from.length; line++) result.push(from[line] ?? '')
  return result.join('\n')
}

const span = (from: number, to: number) => Array.from({ length: to - from }, (_, at) => from + at)

const some = (from: number, to: number, test: (line: number) => boolean) => {
  for (let line = from; line < to; line++) if (test(line)) return true
  return false
}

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

// What the index gets. Lines that are only in the index, neither committed nor on screen, count with the change they
// stand in, since nobody can see or pick them.
export const stagedText = ({ head, index, shown, hunks: seen }: Texts, { old, shown: added }: Picked) => {
  const hunks = index === head ? seen : lineHunks(index, shown)
  const inHead = lineHunks(head, index)
  const toHead = matching(inHead, 'b')
  const isOnlyThere = (line: number) => {
    const hunk = inHead.find(({ fromB, toB }) => fromB <= line && line < toB)
    return hunk !== undefined && some(hunk.fromA, hunk.toA, (before) => old.has(before))
  }
  const touched = new Set(
    hunks
      .filter(({ fromB, toB }) => some(fromB, toB, (line) => added.has(line)))
      .flatMap(({ fromA, toA }) => span(fromA, toA))
  )
  return composed(index, shown, hunks, {
    isTaken: (line) => added.has(line),
    isDropped: (line) => {
      const before = toHead(line)
      return before === null ? touched.has(line) || isOnlyThere(line) : old.has(before)
    }
  })
}

export const unstagedText = ({ head, index, shown }: Texts, { old, shown: added }: Picked) => {
  const toShown = matching(lineHunks(index, shown), 'a')
  return composed(index, head, lineHunks(index, head), {
    isTaken: (line) => old.has(line),
    isDropped: (line) => {
      const now = toShown(line)
      return now !== null && added.has(now)
    }
  })
}

export const discardedText = ({ head, shown, hunks }: Omit<Texts, 'index'>, picked: Picked) =>
  composed(
    shown,
    head,
    hunks.map(({ fromA, toA, fromB, toB }) => ({ fromA: fromB, toA: toB, fromB: fromA, toB: toA })),
    { isTaken: (line) => picked.old.has(line), isDropped: (line) => picked.shown.has(line) }
  )

export const areStaged = ({ head, index, shown, hunks }: Texts): Array<boolean> => {
  if (head === index) return hunks.map(() => false)
  const fromHead = matching(lineHunks(head, index), 'a')
  const fromShown = matching(lineHunks(index, shown), 'b')
  return hunks.map(
    ({ fromA, toA, fromB, toB }) =>
      !some(fromA, toA, (line) => fromHead(line) !== null) && !some(fromB, toB, (line) => fromShown(line) === null)
  )
}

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
