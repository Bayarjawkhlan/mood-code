import { describe, expect, it } from 'vitest'
import { lineHunks } from '@/features/editor/merge'
import { linesOf, pickHunks, pickLines } from './lines'
import { areStaged, discardedText, stagedText, unstagedText } from './staging'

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

// Texts with few different lines, so that many of them repeat. The same seed gives the same texts.
const randomFrom = (seed: number) => {
  let state = seed
  const next = (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((state / 2_147_483_648) * below)
  }
  const text = () =>
    Array.from({ length: next(9) }, () => 'abc'[next(3)] ?? '').join('\n') + (next(4) === 0 ? '' : '\n')
  return { next, text }
}

describe('any texts with repeated lines', () => {
  const cases = Array.from({ length: 4000 }, (_, seed) => {
    const { next, text } = randomFrom(seed + 1)
    return { next, head: text(), shown: text(), older: text() }
  })
  const change = (all: ReturnType<typeof texts>, at: number) => pickHunks(all.hunks.slice(at, at + 1))

  it('gives the file once every change was staged one by one, in any order', () => {
    for (const { next, head, shown } of cases) {
      let index = head
      const { length } = texts(head, index, shown).hunks
      for (let step = 0; step < length; step++) {
        const all = texts(head, index, shown)
        const open = areStaged(all).flatMap((isStaged, at) => (isStaged ? [] : [at]))
        const at = open[next(open.length)]
        if (at === undefined) break
        index = stagedText(all, change(all, at))
      }
      expect({ head, shown, index }).toEqual({ head, shown, index: shown })
      expect(areStaged(texts(head, index, shown)).every(Boolean)).toBe(true)
    }
  })

  it('gives the last commit back once every change was unstaged one by one', () => {
    for (const { next, head, shown } of cases) {
      let index = shown
      const { length } = texts(head, index, shown).hunks
      for (let step = 0; step < length; step++) {
        const all = texts(head, index, shown)
        const staged = areStaged(all).flatMap((isStaged, at) => (isStaged ? [at] : []))
        const at = staged[next(staged.length)]
        if (at === undefined) break
        index = unstagedText(all, change(all, at))
      }
      expect({ head, shown, index }).toEqual({ head, shown, index: head })
    }
  })

  it('gets there from single staged lines too', () => {
    for (const { next, head, shown } of cases) {
      const all = texts(head, head, shown)
      const from = next(all.shown.length)
      const lines = pickLines(all.hunks, 'shown', [{ from, to: from + 1 + next(3) }], all.shown.length)
      const index = stagedText(all, lines)
      const some = texts(head, index, shown)
      expect({ head, shown, index, all: stagedText(some, pickHunks(some.hunks)) }).toMatchObject({ all: shown })
      expect({ head, shown, index, all: unstagedText(some, pickHunks(some.hunks)) }).toMatchObject({ all: head })
    }
  })

  it('leaves nothing of the index inside a change that is staged', () => {
    for (const { head, shown, older } of cases) {
      const all = texts(head, older, shown)
      if (all.hunks.length !== 1 || all.hunks[0]?.fromA !== 0 || all.hunks[0].toA !== all.head.length) continue
      expect(stagedText(all, pickHunks(all.hunks))).toBe(shown)
      expect(unstagedText(all, pickHunks(all.hunks))).toBe(head)
    }
  })

  it('keeps up with a large file', () => {
    const head = Array.from({ length: 20_000 }, (_, at) => `line ${at % 50}`)
    const [shown, index] = [[...head], [...head]]
    for (const at of [5, 9000, 19_990]) shown[at] = 'x'
    index[9000] = 'x'
    const hunks = [5, 9000, 19_990].map((at) => ({ fromA: at, toA: at + 1, fromB: at, toB: at + 1 }))
    const start = performance.now()
    expect(areStaged({ head, index, shown, hunks })).toEqual([false, true, false])
    expect(performance.now() - start).toBeLessThan(500)
  })
})
