import { ChangeSet } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { firstFrom, indexOfMark, mappedMarks, stepFrom } from './find-marks'

const MARKS = [0, 3, 5, 5, 5, 8, 12, 15]

describe('find marks', () => {
  it('finds the mark that is the selection, also next to an empty one', () => {
    expect(indexOfMark(MARKS, 5, 8)).toBe(2)
    expect(indexOfMark(MARKS, 5, 5)).toBe(1)
    expect(indexOfMark(MARKS, 5, 7)).toBe(-1)
    expect(firstFrom(MARKS, 13)).toBe(4)
  })

  it('steps from a match and from between matches, around both ends', () => {
    expect(stepFrom(MARKS, 5, 5, 1)).toBe(2)
    expect(stepFrom(MARKS, 12, 15, 1)).toBe(0)
    expect(stepFrom(MARKS, 0, 3, -1)).toBe(3)
    expect(stepFrom(MARKS, 9, 10, 1)).toBe(3)
    expect(stepFrom(MARKS, 9, 10, -1)).toBe(2)
    expect(stepFrom(MARKS, 20, 20, 1)).toBe(0)
    expect(stepFrom([], 0, 0, 1)).toBe(-1)
  })

  it('moves with an edit and drops what the edit took out', () => {
    const changes = ChangeSet.of({ from: 4, to: 9, insert: 'xy' }, 20)
    expect(mappedMarks(MARKS, changes)).toEqual([0, 3, 9, 12])
  })
})
