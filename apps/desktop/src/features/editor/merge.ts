import { diff } from '@codemirror/merge'
import { ChangeSet } from '@codemirror/state'
import type { Text } from '@codemirror/state'
import { changeBetween } from './changes'

type Change = { from: number; to: number; insert: string }

// Line numbers from 0: lines [fromA, toA) of the old text became lines [fromB, toB) of the new one.
export type Hunk = { fromA: number; toA: number; fromB: number; toB: number }

const DIFF_TIMEOUT_MS = 200
const SURROGATES = 0xd800
const SURROGATE_COUNT = 0x800
const MAX_DISTINCT_LINES = 0xffff - SURROGATE_COUNT

// The merge package diffs strings by character, so every distinct line becomes one character.
const asCharacters = (all: ReadonlyArray<ReadonlyArray<string>>): Array<string> | null => {
  const ids = new Map<string, number>()
  const encoded = all.map((lines) =>
    lines
      .map((line) => {
        const id = ids.get(line) ?? ids.size
        ids.set(line, id)
        return String.fromCharCode(id < SURROGATES ? id : id + SURROGATE_COUNT)
      })
      .join('')
  )
  return ids.size > MAX_DISTINCT_LINES ? null : encoded
}

export const lineHunks = (before: ReadonlyArray<string>, after: ReadonlyArray<string>): Array<Hunk> => {
  const shorter = Math.min(before.length, after.length)
  let start = 0
  while (start < shorter && before[start] === after[start]) start++
  let end = 0
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  if (start === before.length && start === after.length) return []
  const whole = { fromA: start, toA: before.length - end, fromB: start, toB: after.length - end }
  if (whole.fromA === whole.toA || whole.fromB === whole.toB) return [whole]
  const [a, b] = asCharacters([before.slice(start, whole.toA), after.slice(start, whole.toB)]) ?? []
  if (a === undefined || b === undefined) return [whole]
  // The package answers with changes of nothing now and then.
  return diff(a, b, { scanLimit: 10_000, timeout: DIFF_TIMEOUT_MS })
    .filter(({ fromA, toA, fromB, toB }) => fromA < toA || fromB < toB)
    .map((change) => ({
      fromA: change.fromA + start,
      toA: change.toA + start,
      fromB: change.fromB + start,
      toB: change.toB + start
    }))
}

const lineStart = (doc: Text, index: number) => (index < doc.lines ? doc.line(index + 1).from : doc.length)

const changeOf = (before: Text, after: ReadonlyArray<string>, { fromA, toA, fromB, toB }: Hunk): Change => {
  const lines = after.slice(fromB, toB)
  const isLast = toA === before.lines
  const insert = lines.join('\n')
  if (!isLast)
    return {
      from: lineStart(before, fromA),
      to: lineStart(before, toA),
      insert: lines.map((line) => `${line}\n`).join('')
    }
  // The last line has no break of its own, so lines added after it or removed with it take the break before them.
  if (fromA === toA) return { from: before.length, to: before.length, insert: `\n${insert}` }
  if (lines.length === 0) return { from: lineStart(before, fromA) - 1, to: before.length, insert: '' }
  return { from: lineStart(before, fromA), to: before.length, insert }
}

const narrowed = (before: Text, { from, to, insert }: Change): Change => {
  const change = changeBetween(before.sliceString(from, to), insert)
  return { from: from + change.from, to: from + change.to, insert: change.insert }
}

// One change per run of lines that differs, so cursors, folds and scroll between them stay where they are.
export const lineChanges = (before: Text, after: Text): Array<Change> => {
  const lines = after.toJSON()
  return lineHunks(before.toJSON(), lines).map((hunk) => narrowed(before, changeOf(before, lines, hunk)))
}

const isSameHunk = (a: Hunk, linesA: ReadonlyArray<string>, b: Hunk, linesB: ReadonlyArray<string>) =>
  a.fromA === b.fromA &&
  a.toA === b.toA &&
  a.toB - a.fromB === b.toB - b.fromB &&
  linesA.slice(a.fromB, a.toB).every((line, index) => line === linesB[b.fromB + index])

// Their changes, ready to apply to `mine`; null when both sides changed the same or neighbouring lines.
export const mergeChanges = (base: Text, mine: Text, theirs: Text): ChangeSet | null => {
  const [baseLines, mineLines, theirLines] = [base.toJSON(), mine.toJSON(), theirs.toJSON()]
  const myHunks = lineHunks(baseLines, mineLines)
  const theirHunks = lineHunks(baseLines, theirLines).filter(
    (hunk) => !myHunks.some((own) => isSameHunk(own, mineLines, hunk, theirLines))
  )
  const changesOf = (lines: ReadonlyArray<string>, hunks: ReadonlyArray<Hunk>) =>
    hunks.map((hunk) => ({ ...hunk, ...changeOf(base, lines, hunk) }))
  const [myChanges, theirChanges] = [changesOf(mineLines, myHunks), changesOf(theirLines, theirHunks)]
  // At the end of the text two changes can meet without neighbouring lines, and one line would then run into another.
  const isOverlapping = theirChanges.some((change) =>
    myChanges.some(
      (own) => (own.fromA <= change.toA && change.fromA <= own.toA) || (own.from <= change.to && change.from <= own.to)
    )
  )
  if (isOverlapping) return null
  return ChangeSet.of(theirChanges, base.length).map(ChangeSet.of(myChanges, base.length))
}
