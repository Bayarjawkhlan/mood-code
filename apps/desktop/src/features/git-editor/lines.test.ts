import { describe, expect, it } from 'vitest'
import { lineHunks } from '@/features/editor/merge'
import { committedRange, linesOf } from './lines'

const HEAD = 'a\nb\nc\nd\ne\nf\ng\n'

describe('committedRange', () => {
  it('finds the committed lines behind a selection', () => {
    const hunks = lineHunks(linesOf(HEAD), linesOf('new\na\nB\nc\ne\nf\ng\n'))
    expect(committedRange(hunks, { from: 0, to: 1 })).toBeNull()
    expect(committedRange(hunks, { from: 1, to: 2 })).toEqual({ from: 0, to: 1 })
    expect(committedRange(hunks, { from: 2, to: 4 })).toEqual({ from: 1, to: 3 })
    expect(committedRange(hunks, { from: 4, to: 5 })).toEqual({ from: 3, to: 5 })
  })
})
