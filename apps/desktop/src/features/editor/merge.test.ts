import { ChangeSet, Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { lineChanges, lineHunks, mergeChanges } from './merge'

const doc = (text: string) => Text.of(text.split('\n'))

const applied = (before: string, after: string) =>
  ChangeSet.of(lineChanges(doc(before), doc(after)), before.length)
    .apply(doc(before))
    .toString()

const merged = (base: string, mine: string, theirs: string) =>
  mergeChanges(doc(base), doc(mine), doc(theirs))?.apply(doc(mine)).toString() ?? null

describe('lineChanges', () => {
  it('turns one text into the other', () => {
    const texts = [
      '',
      'a',
      'a\n',
      '\n',
      'a\nb\nc',
      'a\nc',
      'b\nc\n',
      'x\na\nb\nc\ny',
      'c\nb\na',
      'a\nb\nc\n\n',
      'A\nb\nC'
    ]
    for (const before of texts)
      for (const after of texts) expect(applied(before, after), `${before} -> ${after}`).toBe(after)
  })

  it('leaves the lines between two changes alone', () => {
    expect(lineChanges(doc('one\ntwo\nthree\nfour\nfive'), doc('one!\ntwo\nthree\nnew\nfour\nfiv'))).toEqual([
      { from: 3, to: 3, insert: '!' },
      { from: 14, to: 14, insert: 'new\n' },
      { from: 22, to: 23, insert: '' }
    ])
  })

  it('works on a random file edited at random', () => {
    let seed = 7
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % below
    }
    for (let round = 0; round < 300; round++) {
      const before = Array.from({ length: random(12) + 1 }, () => 'abc'[random(3)] ?? '')
      const after = [...before]
      for (let edit = random(4); edit >= 0; edit--)
        after.splice(random(after.length + 1), random(3), ...'xy'.slice(random(3)))
      const text = after.join('\n')
      expect(applied(before.join('\n'), text)).toBe(text)
    }
  })
})

describe('lineHunks', () => {
  it('gives no change without a line in it', () => {
    const [before, after] = ['b\nb\nc\na', 'c\na\n'].map((text) => text.split('\n'))
    expect(lineHunks(before ?? [], after ?? [])).toEqual([
      { fromA: 0, toA: 2, fromB: 0, toB: 0 },
      { fromA: 4, toA: 4, fromB: 2, toB: 3 }
    ])
  })
})

describe('mergeChanges', () => {
  const base = 'one\ntwo\nthree\nfour\nfive\nsix'

  it('joins edits that do not touch each other', () => {
    expect(merged(base, 'ONE\ntwo\nthree\nfour\nfive\nsix', 'one\ntwo\nthree\nFOUR\nfive\nsix\nseven')).toBe(
      'ONE\ntwo\nthree\nFOUR\nfive\nsix\nseven'
    )
    expect(merged(base, 'one\nthree\nfour\nfive\nsix', 'one\ntwo\nthree\nfour\nnew\nfive\nsix')).toBe(
      'one\nthree\nfour\nnew\nfive\nsix'
    )
  })

  it('takes a change both sides made once', () => {
    expect(merged(base, 'ONE\ntwo\nthree\nfour\nfive\nSIX', 'ONE\ntwo\nthree\nFOUR\nfive\nsix')).toBe(
      'ONE\ntwo\nthree\nFOUR\nfive\nSIX'
    )
  })

  it('refuses edits of the same or neighbouring lines', () => {
    expect(merged(base, 'one\nTWO\nthree\nfour\nfive\nsix', 'one\n2\nthree\nfour\nfive\nsix')).toBeNull()
    expect(merged(base, 'one\nTWO\nthree\nfour\nfive\nsix', 'one\ntwo\nTHREE\nfour\nfive\nsix')).toBeNull()
    expect(merged(base, `${base}\nmine`, `${base}\ntheirs`)).toBeNull()
  })

  it('refuses two changes that meet at the end of the text', () => {
    expect(merged('x\n', 'x\n\nzz', 'x\nnew\n')).toBeNull()
  })

  it('never makes a line that neither side has', () => {
    let seed = 11
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % below
    }
    let merges = 0
    for (let round = 0; round < 4000; round++) {
      const start = Array.from({ length: random(6) + 1 }, () => ['', 'a', 'b', 'c'][random(4)] ?? '')
      const side = (name: string) => {
        const lines = [...start]
        for (let edit = random(3); edit >= 0; edit--)
          lines.splice(random(lines.length + 1), random(2), ...['', name, `${name}${name}`].slice(random(4)))
        return lines.join('\n')
      }
      const [mine, theirs] = [side('m'), side('t')]
      const text = merged(start.join('\n'), mine, theirs)
      if (text === null) continue
      merges++
      const known = new Set([...start, ...mine.split('\n'), ...theirs.split('\n')])
      expect(text.split('\n').filter((line) => !known.has(line))).toEqual([])
    }
    expect(merges).toBeGreaterThan(500)
  })
})
