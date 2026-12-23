import type { EditorSelection, Text } from '@codemirror/state'
import { lineHunks } from '@/features/editor/merge'
import type { Hunk } from '@/features/editor/merge'
import { headLines, indexLines } from './base'
import { isPickEmpty, pickHunks, pickLines } from './lines'
import type { LineRange, Lines, Picked } from './lines'
import { areStaged } from './staging'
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

// Removed lines after the last line on screen can only be meant at the very end of the text, because the change before
// that line is the one at its start.
export const hunkAtPos = (hunks: ReadonlyArray<Hunk>, doc: Text, pos: number) => {
  const last = hunks.length - 1
  if (pos === doc.length && pos > doc.lineAt(pos).from && hunks[last]?.fromB === doc.lines) return last
  return hunkAt(hunks, doc.lineAt(pos).number - 1)
}

export const posOfHunk = (doc: Text, { fromB }: Hunk) => (fromB < doc.lines ? doc.line(fromB + 1).from : doc.length)

// The change that starts at the cursor or holds it. The line above removed lines does not count: the cursor is there
// after the change before it was reverted, and the same key again would take the neighbour.
export const hunkAtCursor = (hunks: ReadonlyArray<Hunk>, doc: Text, pos: number) => {
  const at = hunkAtPos(hunks, doc, pos)
  const hunk = hunks[at]
  const isAbove = hunk?.fromB === doc.lineAt(pos).number && hunk.toB === hunk.fromB
  return isAbove && posOfHunk(doc, hunk) !== pos ? -1 : at
}

// The same change after the text or the commit moved on. One that only stands nearby is another change.
export const hunkFrom = (hunks: ReadonlyArray<Hunk>, doc: Text, pos: number) => {
  const line = pos === doc.length && pos > doc.lineAt(pos).from ? doc.lines : doc.lineAt(pos).number - 1
  return hunks.findIndex(({ fromB }) => fromB === line)
}

export const rangesOf = (doc: Text, selection: EditorSelection): Array<LineRange> =>
  selection.ranges
    .filter((range) => !range.empty)
    .map(({ from, to }) => {
      const last = doc.lineAt(to)
      // A selection that ends before the first character of a line does not hold that line.
      return { from: doc.lineAt(from).number - 1, to: last.from === to ? last.number - 1 : last.number }
    })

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
  const { head } = selection.main
  const line = doc.lineAt(head).number - 1
  const hunk =
    side === 'shown'
      ? hunks[hunkAtCursor(hunks, doc, head)]
      : hunks.find(({ fromA, toA }) => fromA <= line && line < toA)
  return hunk ? { picked: pickHunks([hunk]), isLines: false } : null
}

export const nextHunk = (hunks: ReadonlyArray<Hunk>, here: number, line: number, step: 1 | -1) => {
  if (hunks.length === 0) return null
  if (here !== -1) return (here + step + hunks.length) % hunks.length
  const after = hunks.findIndex(({ fromB }) => fromB > line)
  if (step === 1) return after === -1 ? 0 : after
  return after === -1 ? hunks.length - 1 : (after - 1 + hunks.length) % hunks.length
}
