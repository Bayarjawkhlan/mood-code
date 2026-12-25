import {
  MAX_REVIEW_NOTE_LINES,
  MAX_REVIEW_NOTE_QUOTE_BYTES,
  type NoteSide,
  type ReviewNoteInput
} from '@mood-code/protocol'
import { utf8Encode } from '@mood-code/protocol/client'

import type { PatchLine } from '@/features/pull-requests/utils'
import type { ReviewNote } from '@/stores/notes'

type CodeLine = Exclude<PatchLine, { kind: 'hunk' }>

export type NoteRange = Pick<ReviewNoteInput, 'side' | 'from' | 'to' | 'quote'> & { first: number; last: number }

const byteLength = (text: string) => utf8Encode(text).length

// A line of a file with Windows line ends carries its \r, and the desktop refuses a quote with a line break in it.
const quoted = (text: string) => text.replaceAll('\r', '')

const numberOn = (line: CodeLine, side: NoteSide) => (side === 'new' ? line.newLine : line.oldLine)

// A note is on one side. Two lines that both exist in the old file, one of them removed, are about the old file.
function sideOf(start: CodeLine, end: CodeLine): NoteSide {
  const isOld = start.oldLine !== null && end.oldLine !== null
  return isOld && (start.kind === 'remove' || end.kind === 'remove') ? 'old' : 'new'
}

// Null when either line is a hunk header or another hunk begins between them: the lines in the gap are not shown.
export function noteRange(lines: readonly PatchLine[], a: number, b: number): NoteRange | null {
  const picked = lines.slice(Math.min(a, b), Math.max(a, b) + 1)
  const code = picked.filter((line): line is CodeLine => line.kind !== 'hunk')
  const start = code[0]
  const end = code.at(-1)
  if (!start || !end || code.length !== picked.length) return null
  const side = sideOf(start, end)
  const offset = Math.min(a, b)
  const included = code.flatMap((line, at) => {
    const number = numberOn(line, side)
    return number === null ? [] : [{ index: offset + at, number, text: quoted(line.text) }]
  })
  const first = included[0]
  const last = included.at(-1)
  if (!first || !last) return null
  return {
    side,
    from: first.number,
    to: last.number,
    quote: included.map((line) => line.text),
    first: first.index,
    last: last.index
  }
}

export function rangeIncludes(lines: readonly PatchLine[], range: NoteRange, index: number) {
  const line = lines[index]
  if (!line || line.kind === 'hunk' || index < range.first || index > range.last) return false
  return numberOn(line, range.side) !== null
}

export function rangeTooLong(range: Pick<NoteRange, 'quote'>) {
  return range.quote.length > MAX_REVIEW_NOTE_LINES || byteLength(range.quote.join('\n')) > MAX_REVIEW_NOTE_QUOTE_BYTES
}

type SideLine = { index: number; number: number; text: string }

function sideLines(lines: readonly PatchLine[], side: NoteSide): SideLine[] {
  return lines.flatMap((line, index) => {
    if (line.kind === 'hunk') return []
    const number = numberOn(line, side)
    return number === null ? [] : [{ index, number, text: quoted(line.text) }]
  })
}

// Where the quoted lines stand in this diff; the closest place wins when they appear more than once.
function findNote(lines: readonly SideLine[], note: ReviewNote): SideLine[] | null {
  let best: SideLine[] | null = null
  let distance = Infinity
  for (let at = 0; at + note.quote.length <= lines.length; at++) {
    const found = lines.slice(at, at + note.quote.length)
    const start = found[0]
    if (!start || Math.abs(start.number - note.from) >= distance) continue
    if (!found.every((line, offset) => line.text === note.quote[offset] && line.number === start.number + offset))
      continue
    best = found
    distance = Math.abs(start.number - note.from)
  }
  return best
}

export type PlacedNotes = {
  after: ReadonlyMap<number, ReviewNote[]>
  marked: ReadonlySet<number>
  hidden: ReviewNote[]
}

// Each scope numbers a file's lines its own way, so a note goes where its quoted lines are, not by number alone.
export function placeNotes(lines: readonly PatchLine[], notes: readonly ReviewNote[]): PlacedNotes {
  const after = new Map<number, ReviewNote[]>()
  const marked = new Set<number>()
  const hidden: ReviewNote[] = []
  const sides = { old: sideLines(lines, 'old'), new: sideLines(lines, 'new') }
  for (const note of notes) {
    const found = findNote(sides[note.side], note)
    const last = found?.at(-1)
    if (!found || !last) {
      hidden.push(note)
      continue
    }
    for (const line of found) marked.add(line.index)
    after.set(last.index, [...(after.get(last.index) ?? []), note])
  }
  return { after, marked, hidden }
}

export function noteInputs(notes: readonly ReviewNote[]): ReviewNoteInput[] {
  return notes.map(({ path, side, from, to, quote, text }) => ({ path, side, from, to, quote, text }))
}

export function storedBytes(notes: Record<string, readonly ReviewNote[]>) {
  return byteLength(JSON.stringify(notes))
}
