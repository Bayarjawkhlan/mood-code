import {
  MAX_REVIEW_NOTES,
  MAX_REVIEW_NOTES_BYTES,
  MAX_REVIEW_NOTE_LINES,
  MAX_REVIEW_NOTE_QUOTE_BYTES,
  MAX_REVIEW_NOTE_TEXT_CHARS
} from '@mood-code/protocol'
import type { ReviewNoteInput } from '@mood-code/protocol'
import type { ReviewNote } from '@/features/review-notes/types'
import { byteLength } from './clip'

const MAX_PATH_CHARS = 1024

const LINE_BREAKS = /[\n\r]/

const CONTROL = /\p{Cc}/u

const isInsidePath = (path: string) =>
  path !== '' &&
  path.length <= MAX_PATH_CHARS &&
  !CONTROL.test(path) &&
  !path.startsWith('/') &&
  path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')

const isLine = (line: number) => Number.isInteger(line) && line >= 1

const noteProblem = ({ path, side, from, to, quote, text }: ReviewNoteInput) => {
  if (!isInsidePath(path)) return 'A note needs a file inside the thread’s folder.'
  if (side !== 'old' && side !== 'new') return 'A note needs a side.'
  if (!isLine(from) || !isLine(to) || to < from) return 'A note needs a valid line range.'
  if (to - from >= MAX_REVIEW_NOTE_LINES) return `A note covers at most ${MAX_REVIEW_NOTE_LINES} lines.`
  if (quote.length !== to - from + 1 || quote.some((line) => LINE_BREAKS.test(line))) {
    return 'A note quotes exactly the lines it is about.'
  }
  if (byteLength(quote.join('\n')) > MAX_REVIEW_NOTE_QUOTE_BYTES) return 'The quoted lines of a note are too long.'
  if (text.trim() === '') return 'A note needs a text.'
  if (text.length > MAX_REVIEW_NOTE_TEXT_CHARS) return `A note has at most ${MAX_REVIEW_NOTE_TEXT_CHARS} characters.`
  return null
}

export const notesProblem = (notes: ReadonlyArray<ReviewNoteInput>) => {
  if (notes.length === 0) return 'There are no notes to send.'
  if (notes.length > MAX_REVIEW_NOTES) return `Send at most ${MAX_REVIEW_NOTES} notes at once.`
  const problem = notes.map(noteProblem).find((found) => found !== null)
  if (problem) return problem
  return byteLength(JSON.stringify(notes)) > MAX_REVIEW_NOTES_BYTES ? 'These notes are too long to send at once.' : null
}

export const toReviewNotes = (notes: ReadonlyArray<ReviewNoteInput>): Array<ReviewNote> =>
  notes.map(({ path, side, from, to, quote, text }, index) => ({
    id: String(index),
    path,
    side,
    from,
    to,
    quote,
    text,
    outdated: false,
    createdAt: index
  }))
