import { describe, expect, it } from 'vitest'
import { lineHunks } from '@/features/editor/merge'
import {
  areStaged,
  committedRange,
  discardedText,
  linesOf,
  pickHunks,
  pickLines,
  stagedText,
  unstagedText
} from './lines'

const texts = (head: string, index: string, shown: string) => {
  const lines = { head: linesOf(head), index: linesOf(index), shown: linesOf(shown) }
  const hunks = lineHunks(lines.head, lines.shown)
  return { ...lines, hunks, index: head === index ? lines.head : lines.index }
}

const HEAD = 'a\nb\nc\nd\ne\nf\ng\n'

describe('staging a change', () => {
  it('takes only the change that was picked', () => {
    const all = texts(HEAD, HEAD, 'A\nb\nc\nd\ne\nnew\nf\n')
    const hunks = lineHunks(all.head, all.shown)
    expect(hunks).toHaveLength(3)
    expect(stagedText(all, pickHunks(hunks.slice(0, 1)))).toBe('A\nb\nc\nd\ne\nf\ng\n')
    expect(stagedText(all, pickHunks(hunks.slice(1, 2)))).toBe('a\nb\nc\nd\ne\nnew\nf\ng\n')
    expect(stagedText(all, pickHunks(hunks.slice(2)))).toBe('a\nb\nc\nd\ne\nf\n')
    expect(stagedText(all, pickHunks(hunks))).toBe('A\nb\nc\nd\ne\nnew\nf\n')
  })

  it('keeps what is staged elsewhere and replaces what is staged there', () => {
    const all = texts(HEAD, 'a\nB1\nc\nd\ne\nF\ng\n', 'a\nB2\nc\nd\ne\nf\ng\n')
    const hunks = lineHunks(all.head, all.shown)
    expect(stagedText(all, pickHunks(hunks))).toBe('a\nB2\nc\nd\ne\nF\ng\n')
  })

  it('stages lines removed after they were staged changed', () => {
    const all = texts(HEAD, 'a\nB1\nc\nd\ne\nf\ng\n', 'a\nc\nd\ne\nf\ng\n')
    expect(stagedText(all, pickHunks(lineHunks(all.head, all.shown)))).toBe('a\nc\nd\ne\nf\ng\n')
  })

  it('knows what is staged, and takes it back', () => {
    const all = texts(HEAD, 'a\nB\nc\nd\ne\nf\n', 'a\nB\nc\nd\nE\nf\n')
    const hunks = lineHunks(all.head, all.shown)
    expect(areStaged(all)).toEqual([true, false, true])
    expect(unstagedText(all, pickHunks(hunks.slice(0, 1)))).toBe('a\nb\nc\nd\ne\nf\n')
    expect(unstagedText(all, pickHunks(hunks.slice(2)))).toBe('a\nB\nc\nd\ne\nf\ng\n')
    expect(areStaged(texts(HEAD, HEAD, 'x'))).toEqual([false])
  })

  it('keeps a missing last line break apart from the text', () => {
    const all = texts('a\nb', 'a\nb', 'a\nb\n')
    expect(stagedText(all, pickHunks(lineHunks(all.head, all.shown)))).toBe('a\nb\n')
    const cut = texts('a\nb\n', 'a\nb\n', 'a\nc')
    expect(stagedText(cut, pickHunks(lineHunks(cut.head, cut.shown)))).toBe('a\nc')
  })
})

describe('picking lines', () => {
  const stage = (head: string, shown: string, side: 'old' | 'shown', from: number, to: number) => {
    const all = texts(head, head, shown)
    const picked = pickLines(
      lineHunks(all.head, all.shown),
      side,
      [{ from, to }],
      (side === 'old' ? all.head : all.shown).length
    )
    return stagedText(all, picked)
  }

  it('takes a line changed one for one with its old version', () => {
    expect(stage('a\nb\nc\nd\n', 'a\nB\nC\nd\n', 'shown', 2, 3)).toBe('a\nb\nC\nd\n')
    expect(stage('a\nb\nc\nd\n', 'a\nB\nC\nd\n', 'old', 1, 2)).toBe('a\nB\nc\nd\n')
  })

  it('adds some new lines without removing the old ones', () => {
    expect(stage('a\nb\nc\n', 'a\nX\nY\nZ\nc\n', 'shown', 2, 3)).toBe('a\nb\nY\nc\n')
    expect(stage('a\nb\nc\n', 'a\nX\nY\nZ\nc\n', 'shown', 1, 4)).toBe('a\nX\nY\nZ\nc\n')
  })

  it('takes removed lines only with the lines around them', () => {
    expect(stage('a\nb\nc\nd\n', 'a\nd\n', 'shown', 0, 1)).toBe('a\nb\nc\nd\n')
    expect(stage('a\nb\nc\nd\n', 'a\nd\n', 'shown', 0, 2)).toBe('a\nd\n')
    expect(stage('a\nb\nc\nd\n', 'a\nd\n', 'old', 1, 2)).toBe('a\nc\nd\n')
    expect(stage('a\nb', 'a', 'shown', 0, 1)).toBe('a')
  })
})

describe('discarding', () => {
  const discard = (head: string, shown: string, side: 'old' | 'shown', from: number, to: number) => {
    const [a, b] = [linesOf(head), linesOf(shown)]
    const hunks = lineHunks(a, b)
    return discardedText(
      { head: a, shown: b, hunks },
      pickLines(hunks, side, [{ from, to }], (side === 'old' ? a : b).length)
    )
  }

  it('brings back only the lines that were picked', () => {
    expect(discard('a\nb\nc\nd\n', 'a\nB\nC\nd\n', 'shown', 1, 2)).toBe('a\nb\nC\nd\n')
    expect(discard('a\nb\nc\nd\n', 'a\nd\n', 'old', 2, 3)).toBe('a\nc\nd\n')
    expect(discard('a\nd\n', 'a\nb\nc\nd\n', 'shown', 1, 2)).toBe('a\nc\nd\n')
    expect(discard('a\nb\nc\n', 'a\nX\nY\nZ\nc\n', 'shown', 2, 3)).toBe('a\nX\nZ\nc\n')
  })

  it('gives the committed text back for every change', () => {
    const [a, b] = [linesOf(HEAD), linesOf('A\nb\nd\ne\nnew\nf\ng')]
    const hunks = lineHunks(a, b)
    expect(discardedText({ head: a, shown: b, hunks }, pickHunks(hunks))).toBe(HEAD)
  })
})

describe('committedRange', () => {
  it('finds the committed lines behind a selection', () => {
    const hunks = lineHunks(linesOf(HEAD), linesOf('new\na\nB\nc\ne\nf\ng\n'))
    expect(committedRange(hunks, { from: 0, to: 1 })).toBeNull()
    expect(committedRange(hunks, { from: 1, to: 2 })).toEqual({ from: 0, to: 1 })
    expect(committedRange(hunks, { from: 2, to: 4 })).toEqual({ from: 1, to: 3 })
    expect(committedRange(hunks, { from: 4, to: 5 })).toEqual({ from: 3, to: 5 })
  })
})
