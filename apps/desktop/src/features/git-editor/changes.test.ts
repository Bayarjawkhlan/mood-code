import '@/lib/page-stub'
import { describe, expect, it } from 'vitest'
import { hunkAt, nextHunk } from './changes'

const hunk = (fromA: number, toA: number, fromB: number, toB: number) => ({ fromA, toA, fromB, toB })
// Line 3 changed, lines 8 and 9 are new, and something after line 14 was removed.
const HUNKS = [hunk(3, 4, 3, 4), hunk(8, 8, 8, 10), hunk(13, 16, 15, 15)]

describe('finding the change at a line', () => {
  it('counts removed lines for the lines on both sides of them', () => {
    expect([3, 8, 9, 14, 15].map((line) => hunkAt(HUNKS, line))).toEqual([0, 1, 1, 2, 2])
    expect([2, 4, 10, 13, 16].map((line) => hunkAt(HUNKS, line))).toEqual([-1, -1, -1, -1, -1])
  })
})

describe('going to the next change', () => {
  it('goes both ways from between two changes', () => {
    expect(nextHunk(HUNKS, 5, 1)).toBe(1)
    expect(nextHunk(HUNKS, 5, -1)).toBe(0)
  })

  it('goes around at both ends', () => {
    expect(nextHunk(HUNKS, 15, 1)).toBe(0)
    expect(nextHunk(HUNKS, 3, -1)).toBe(2)
    expect(nextHunk(HUNKS, 0, -1)).toBe(2)
    expect(nextHunk(HUNKS, 30, 1)).toBe(0)
  })

  it('has nowhere to go without changes', () => {
    expect(nextHunk([], 0, 1)).toBeNull()
  })
})
