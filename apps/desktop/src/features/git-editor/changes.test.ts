import '@/lib/page-stub'
import { EditorSelection, Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { lineHunks } from '@/features/editor/merge'
import { hunkAt, hunkAtCursor, hunkAtPos, hunkFrom, nextHunk, pickedAt, posOfHunk } from './changes'
import type { Changes } from './changes'

const hunk = (fromA: number, toA: number, fromB: number, toB: number) => ({ fromA, toA, fromB, toB })
// Line 3 changed, lines 8 and 9 are new, and something after line 14 was removed.
const HUNKS = [hunk(3, 4, 3, 4), hunk(8, 8, 8, 10), hunk(13, 16, 15, 15)]

describe('finding the change at a line', () => {
  it('counts removed lines for the lines on both sides of them', () => {
    expect([3, 8, 9, 14, 15].map((line) => hunkAt(HUNKS, line))).toEqual([0, 1, 1, 2, 2])
    expect([2, 4, 10, 13, 16].map((line) => hunkAt(HUNKS, line))).toEqual([-1, -1, -1, -1, -1])
  })
})

describe('removed lines with one line kept between them', () => {
  const cases = [
    ['in the middle', 'a\nX\nb\nY\nc\n', 'a\nb\nc\n'],
    ['at the start', 'X\na\nY\nb\n', 'a\nb\n'],
    ['at the end', 'a\nX\nb\nY', 'a\nb'],
    ['at the end after a line break', 'a\nX\nb\nY\n', 'a\nb\n'],
    ['around the only line', 'X\na\nY', 'a']
  ] as const

  it.each(cases)('are two changes with a place of their own %s', (_name, before, after) => {
    const [head, doc] = [before.split('\n'), Text.of(after.split('\n'))]
    const hunks = lineHunks(head, after.split('\n'))
    expect(hunks).toHaveLength(2)
    hunks.forEach((one, index) => {
      const pos = posOfHunk(doc, one)
      expect(hunkFrom(hunks, doc, pos)).toBe(index)
      expect(hunkAtPos(hunks, doc, pos)).toBe(index)
      const picked = pickedAt({ hunks } as unknown as Changes, doc, EditorSelection.single(pos))
      expect([...(picked?.picked.old ?? [])].map((line) => head[line])).toEqual(index === 0 ? ['X'] : ['Y'])
      expect(nextHunk(hunks, hunkAtCursor(hunks, doc, pos), doc.lineAt(pos).number - 1, 1)).toBe(1 - index)
    })
  })
})

it('goes to removed lines from the line above them', () => {
  const doc = Text.of(['a', 'b', 'c', ''])
  const hunks = lineHunks('a\nX\nb\nY\nc\n'.split('\n'), doc.toJSON())
  expect(nextHunk(hunks, hunkAtCursor(hunks, doc, 0), 0, 1)).toBe(0)
  expect(hunkAtCursor(hunks, doc, doc.line(2).from)).toBe(0)
})

describe('doing the same twice', () => {
  const head = 'a\nb\nX\nc\n'.split('\n')
  const before = Text.of(['a', 'new', 'b', 'c', ''])
  const after = Text.of(['a', 'b', 'c', ''])

  it('does not go on to the change below once the first one is reverted', () => {
    const [added, removed] = lineHunks(head, before.toJSON())
    if (!added || !removed) throw new Error('two changes expected')
    const start = posOfHunk(before, added)
    expect(hunkFrom([added, removed], before, start)).toBe(0)
    const left = lineHunks(head, after.toJSON())
    expect(left).toHaveLength(1)
    expect(hunkFrom(left, after, start)).toBe(-1)
    expect(pickedAt({ hunks: left } as unknown as Changes, after, EditorSelection.single(start))).toBeNull()
  })
})

describe('going to the next change', () => {
  const next = (line: number, step: 1 | -1) => nextHunk(HUNKS, hunkAt(HUNKS, line), line, step)

  it('goes both ways from between two changes', () => {
    expect(next(5, 1)).toBe(1)
    expect(next(5, -1)).toBe(0)
  })

  it('goes around at both ends', () => {
    expect(next(15, 1)).toBe(0)
    expect(next(3, -1)).toBe(2)
    expect(next(0, -1)).toBe(2)
    expect(next(30, 1)).toBe(0)
  })

  it('has nowhere to go without changes', () => {
    expect(nextHunk([], -1, 0, 1)).toBeNull()
  })
})
