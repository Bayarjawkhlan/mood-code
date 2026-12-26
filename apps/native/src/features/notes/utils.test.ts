import { describe, expect, it } from 'vitest'

import { parsePatch } from '@/features/pull-requests/utils'
import type { ReviewNote } from '@/stores/notes'

import { noteRange, placeNotes, rangeIncludes, rangeTooLong } from './utils'

const lines = parsePatch(
  [
    '@@ -10,4 +10,5 @@',
    ' const a = 1',
    '-const b = 2',
    '-const c = 3',
    '+const b = 20',
    '+const c = 30',
    '+const d = 40',
    ' export { a }',
    '@@ -40,2 +41,2 @@',
    ' end()\r',
    '-old()',
    '+fresh()'
  ].join('\n')
)

const note = (patch: Partial<ReviewNote>): ReviewNote => ({
  id: 'n',
  path: 'a.ts',
  side: 'new',
  from: 11,
  to: 11,
  quote: ['const b = 20'],
  text: 'why?',
  scope: { scope: 'thread' },
  ...patch
})

describe('noteRange', () => {
  it('takes one line on its own side', () => {
    expect(noteRange(lines, 4, 4)).toMatchObject({ side: 'new', from: 11, to: 11, quote: ['const b = 20'] })
    expect(noteRange(lines, 2, 2)).toMatchObject({ side: 'old', from: 11, to: 11, quote: ['const b = 2'] })
    expect(noteRange(lines, 1, 1)).toMatchObject({ side: 'new', from: 10, to: 10 })
  })

  it('has one quoted line for every line of the range, in either order', () => {
    const range = noteRange(lines, 7, 1)
    expect(range).toMatchObject({ side: 'new', from: 10, to: 14 })
    expect(range?.quote).toEqual(['const a = 1', 'const b = 20', 'const c = 30', 'const d = 40', 'export { a }'])
    const old = noteRange(lines, 1, 3)
    expect(old).toMatchObject({ side: 'old', from: 10, to: 12 })
    expect(old?.quote).toHaveLength(3)
  })

  it('is about the new file when it goes from a removed line to an added one', () => {
    expect(noteRange(lines, 3, 5)).toMatchObject({ side: 'new', from: 11, to: 12, first: 4, last: 5 })
  })

  it('refuses a hunk header and a range over two hunks', () => {
    expect(noteRange(lines, 0, 0)).toBeNull()
    expect(noteRange(lines, 5, 9)).toBeNull()
  })

  it('drops the carriage return of a Windows line', () => {
    expect(noteRange(lines, 9, 9)?.quote).toEqual(['end()'])
  })

  it('highlights only the lines the note quotes', () => {
    const range = noteRange(lines, 1, 5)
    if (!range) throw new Error('no range')
    expect([1, 2, 3, 4, 5, 6].filter((index) => rangeIncludes(lines, range, index))).toEqual([1, 4, 5])
  })

  it('knows when a quote is over the limits', () => {
    expect(rangeTooLong({ quote: Array.from({ length: 200 }, () => 'x') })).toBe(false)
    expect(rangeTooLong({ quote: Array.from({ length: 201 }, () => 'x') })).toBe(true)
    expect(rangeTooLong({ quote: ['ü'.repeat(9000)] })).toBe(true)
  })
})

describe('placeNotes', () => {
  it('puts a note under its last line and marks every line of it', () => {
    const placed = placeNotes(lines, [note({ to: 12, quote: ['const b = 20', 'const c = 30'] })])
    expect(placed.after.get(5)).toHaveLength(1)
    expect([...placed.marked]).toEqual([4, 5])
    expect(placed.hidden).toEqual([])
  })

  it('follows lines that moved, and keeps a note whose lines are not in this diff apart', () => {
    const moved = note({ id: 'moved', from: 400, to: 400, quote: ['fresh()'] })
    const gone = note({ id: 'gone', quote: ['const b = 21'] })
    const placed = placeNotes(lines, [moved, gone])
    expect(placed.after.get(11)?.map((item) => item.id)).toEqual(['moved'])
    expect(placed.hidden.map((item) => item.id)).toEqual(['gone'])
  })
})
