import '@/lib/page-stub'
import { ensureSyntaxTree } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { EditorState, Text } from '@codemirror/state'
import type { ChangeSpec } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { bookmarkAt, followed, nextBookmark, settled } from './bookmark-places'
import { bracketsIn } from './bracket-colors'
import { activeGuide, guideCounter } from './indent-guides'
import { parseRulers } from './indentation'
import { overlapsOf } from './whitespace'

const textOf = (...lines: Array<string>) => Text.of(lines)

describe('indent guides', () => {
  const doc = textOf('a {', '  b {', '', '    c', '  }', '', '}', 'd')
  const counts = guideCounter(doc, 2, 2)
  it('counts levels, and carries them over blank lines', () =>
    expect(Array.from({ length: 8 }, (_, index) => counts(index + 1))).toEqual([0, 1, 2, 2, 1, 1, 0, 0]))
  it('reads tabs by their width', () => {
    const tabs = guideCounter(textOf('\ta', '  \tb', '\t  c'), 4, 4)
    expect([tabs(1), tabs(2), tabs(3)]).toEqual([1, 1, 2])
  })
  it('marks the block around the cursor, or the one its line opens or ends', () => {
    expect(activeGuide(counts, 4, 1, 8)).toEqual({ index: 1, top: 3, bottom: 4 })
    expect(activeGuide(counts, 2, 1, 8)).toEqual({ index: 1, top: 3, bottom: 4 })
    expect(activeGuide(counts, 7, 1, 8)).toEqual({ index: 0, top: 2, bottom: 6 })
    expect(activeGuide(counts, 8, 1, 8)).toBeNull()
  })
})

describe('bracket colors', async () => {
  const depths = async (name: string, doc: string, from = 0) => {
    const language = await languages.find((item) => item.name === name)?.load()
    const state = EditorState.create({ doc, extensions: language ?? [] })
    ensureSyntaxTree(state, doc.length, 5000)
    return bracketsIn(state.update({}).state, from, doc.length)
      .map((bracket) => `${doc.slice(bracket.from, bracket.to)}${bracket.depth}`)
      .join(' ')
  }
  it('gives a pair the same depth, not in strings and comments', async () =>
    expect(await depths('TypeScript', 'f(a[0], { b: "(" }) // (')).toBe('(0 [1 ]1 {1 }1 )0'))
  it('knows the depth of what is scrolled to', async () => {
    const doc = `const a = [\n${'  { b: [1] },\n'.repeat(500)}]`
    expect(await depths('TypeScript', doc, doc.length - 15)).toBe('{1 [2 ]2 }1 ]0')
  })
  it('counts the text where the grammar has no pairs', async () =>
    expect(await depths('Shell', 'a() {\n  b "$(c)" # (\n  (d)\n}', 6)).toBe('(1 )1 (1 )1 }0'))
})

it('reads rulers', () => {
  expect(parseRulers('80, 120 80;0 9999')).toEqual([80, 120])
  expect(parseRulers('')).toEqual([])
})

it('shows whitespace only where the selection is', () =>
  expect(
    overlapsOf(
      [
        { from: 0, to: 5 },
        { from: 8, to: 20 }
      ],
      [{ from: 3, to: 10 }]
    )
  ).toEqual([
    { from: 3, to: 5 },
    { from: 8, to: 10 }
  ]))

describe('bookmarks', () => {
  const doc = textOf('one', 'two', 'three', 'four')
  const marked = [bookmarkAt(doc, 2), bookmarkAt(doc, 4)]
  const after = (changes: ChangeSpec) => {
    const { state, changes: set } = EditorState.create({ doc }).update({ changes })
    return followed(marked, set, doc, state.doc).map(({ line, text }) => `${line} ${text}`)
  }
  it('stay on their line', () => {
    expect(after({ from: 0, insert: 'zero\n' })).toEqual(['3 two', '5 four'])
    expect(after({ from: 4, insert: '\n' })).toEqual(['3 two', '5 four'])
    expect(after({ from: 5, insert: 'X' })).toEqual(['2 tXwo', '4 four'])
    expect(after({ from: 4, to: 8 })).toEqual(['3 four'])
    expect(after({ from: 3, to: 7 })).toEqual(['3 four'])
    expect(after({ from: 4, to: 7 })).toEqual(['2 ', '4 four'])
  })
  it('follow a line that is written again elsewhere', () =>
    expect(after({ from: 0, to: doc.length, insert: 'four\none\nthree\ntwo' })).toEqual(['1 four', '4 two']))
  it('find their line in a file that changed while it was closed', () => {
    expect(settled(marked, textOf('new', 'one', 'two', 'three', 'four')).map(({ line }) => line)).toEqual([3, 5])
    expect(settled(marked, textOf('other')).map(({ line }) => line)).toEqual([1])
    expect(settled(marked, doc)).toBe(marked)
  })
  it('go round at the ends', () => {
    expect(nextBookmark(marked, 4, 1)?.line).toBe(2)
    expect(nextBookmark(marked, 2, -1)?.line).toBe(4)
    expect(nextBookmark([], 2, -1)).toBeUndefined()
  })
})
