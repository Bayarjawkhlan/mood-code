import type { EditorSelection, Text } from '@codemirror/state'
import { lineHunks } from '@/features/editor/merge'
import type { Hunk } from '@/features/editor/merge'
import { headLines, indexLines } from './base'
import { areStaged, isPickEmpty, pickHunks, pickLines } from './lines'
import type { LineRange, Lines, Picked } from './lines'
import type { KnownBase } from './types'

export type Changes = {
  base: KnownBase
  doc: Text
  shown: Lines
  hunks: ReadonlyArray<Hunk>
  staged: ReadonlyArray<boolean>
}

const lineCache = new WeakMap<Text, Lines>()

const linesIn = (doc: Text): Lines => {
  const known = lineCache.get(doc)
  if (known) return known
  const lines = doc.toJSON()
  lineCache.set(doc, lines)
  return lines
}

let newest: Changes | null = null

// Two groups with one file ask for the same thing one after another.
export const changesOf = (base: KnownBase, doc: Text): Changes => {
  if (newest && newest.base === base && newest.doc === doc) return newest
  const [head, shown] = [headLines(base), linesIn(doc)]
  const hunks = lineHunks(head, shown)
  const staged = areStaged({ head, index: indexLines(base), shown, hunks })
  newest = { base, doc, shown, hunks, staged }
  return newest
}

// The change at a line, from 0. Removed lines belong to the lines on both sides of where they were.
export const hunkAt = (hunks: ReadonlyArray<Hunk>, line: number) => {
  const on = hunks.findIndex(({ fromB, toB }) => fromB <= line && line < toB)
  if (on !== -1) return on
  return hunks.findIndex(({ fromB, toB }) => fromB === toB && (fromB === line || fromB === line + 1))
}

export const rangesOf = (doc: Text, selection: EditorSelection): Array<LineRange> =>
  selection.ranges
    .filter((range) => !range.empty)
    .map(({ from, to }) => {
      const last = doc.lineAt(to)
      // A selection that ends before the first character of a line does not hold that line.
      return { from: doc.lineAt(from).number - 1, to: last.from === to ? last.number - 1 : last.number }
    })

// The selected lines, or the whole change at the cursor. Null when there is no change.
export const pickedAt = (
  { hunks }: Changes,
  doc: Text,
  selection: EditorSelection,
  side: keyof Picked = 'shown'
): { picked: Picked; isLines: boolean } | null => {
  const ranges = rangesOf(doc, selection)
  if (ranges.length > 0) {
    const picked = pickLines(hunks, side, ranges, doc.lines)
    return isPickEmpty(picked) ? null : { picked, isLines: true }
  }
  const line = doc.lineAt(selection.main.head).number - 1
  const hunk =
    side === 'shown' ? hunks[hunkAt(hunks, line)] : hunks.find(({ fromA, toA }) => fromA <= line && line < toA)
  return hunk ? { picked: pickHunks([hunk]), isLines: false } : null
}

export const nextHunk = (hunks: ReadonlyArray<Hunk>, line: number, step: 1 | -1) => {
  if (hunks.length === 0) return null
  const here = hunkAt(hunks, line)
  if (here !== -1) return (here + step + hunks.length) % hunks.length
  const after = hunks.findIndex(({ fromB }) => fromB > line)
  if (step === 1) return after === -1 ? 0 : after
  return after === -1 ? hunks.length - 1 : (after - 1 + hunks.length) % hunks.length
}
