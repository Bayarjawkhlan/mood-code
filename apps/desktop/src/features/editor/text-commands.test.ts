import { history, undo } from '@codemirror/commands'
import { ensureSyntaxTree } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { EditorSelection, EditorState } from '@codemirror/state'
import type { Extension, StateCommand } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { changeCase, toCase } from './change-case'
import { regionsAt } from './fold-levels'
import { joinLines, sortLinesDown, sortLinesUp, uniqueLines } from './line-commands'
import { expandSelection, selectionSteps, shrinkSelection } from './selection-steps'
import { transpose } from './transpose'

const js = await languages.find(({ name }) => name === 'TypeScript')?.load()

// `|` marks a cursor, `[` and `]` a selection.
const stateOf = (text: string, extensions: Extension = []) => {
  const ranges: Array<[number, number]> = []
  let doc = ''
  let start = 0
  for (const char of text) {
    if (char === '|') ranges.push([doc.length, doc.length])
    else if (char === '[') start = doc.length
    else if (char === ']') ranges.push([start, doc.length])
    else doc += char
  }
  return EditorState.create({
    doc,
    selection: EditorSelection.create(ranges.map(([from, to]) => EditorSelection.range(from, to))),
    extensions: [EditorState.allowMultipleSelections.of(true), history(), extensions]
  })
}

const shown = (state: EditorState) => {
  let text = ''
  let at = 0
  for (const { from, to, empty } of state.selection.ranges) {
    text += `${state.sliceDoc(at, from)}${empty ? '|' : `[${state.sliceDoc(from, to)}]`}`
    at = to
  }
  return text + state.sliceDoc(at)
}

const run = (command: StateCommand, before: EditorState) => {
  let state = before
  command({ state, dispatch: (transaction) => (state = transaction.state) })
  return state
}

const after = (command: StateCommand, text: string) => {
  const before = stateOf(text)
  const state = run(command, before)
  // One undo step takes all of it back.
  expect(run(undo, state).doc.toString()).toBe(before.doc.toString())
  return shown(state)
}

describe('join lines', () => {
  it.each([
    ['a|b\n    c', 'ab| c'],
    ['a  |\n\tb\nc', 'a| b\nc'],
    ['[a\nb\nc]\nd', '[a b c]\nd'],
    ['[a\nb\n]c', '[a b\n]c'],
    ['a|\n\nb', 'a|\nb'],
    ['[a\n\n\n  b]', '[a b]'],
    ['|\n  b', '|  b'],
    ['a|\nb\nc|\nd', 'a| b\nc| d'],
    ['a|\nb|\nc', 'a| b| c'],
    ['日本|\n  👩‍👩‍👧語', '日本| 👩‍👩‍👧語'],
    ['a|', 'a|']
  ])('%j', (text, expected) => expect(after(joinLines, text)).toBe(expected))
})

describe('sort and unique lines', () => {
  it('sorts what is selected, each selection by itself', () => {
    expect(after(sortLinesUp, 'z\n[c\na\nb]\ny')).toBe('z\n[a\nb\nc]\ny')
    expect(after(sortLinesUp, '[b\na]\nx\n[d\nc]')).toBe('[a\nb]\nx\n[c\nd]')
    expect(after(sortLinesUp, '[b\na\n]0')).toBe('[a\nb]\n0')
    expect(after(sortLinesDown, '[ä\nz\nB\na👍]')).toBe('[z\nB\na👍\nä]')
  })
  it('takes the whole text without a selection, and leaves the last line break alone', () => {
    expect(after(sortLinesUp, 'c\n|a\nb\n')).toBe('a\n|b\nc\n')
    expect(after(uniqueLines, 'a\nb\na\nb\nc|\n')).toBe('a\nb\nc|\n')
  })
  it('keeps the first of the same lines', () => {
    expect(after(uniqueLines, '[b\na\nb\n  a\na]\nb')).toBe('[b\na\n  a]\nb')
  })
  it('leaves one selected line alone', () => expect(after(sortLinesUp, 'b\n[a]')).toBe('b\n[a]'))
})

describe('change case', () => {
  it.each([
    ['upper', 'straße ñ', 'STRASSE Ñ'],
    ['lower', 'ÀB', 'àb'],
    ['title', "don't STOP the_fox über", "Don't Stop The_Fox Über"],
    ['camel', 'XMLHttpRequest', 'xmlHttpRequest'],
    ['camel', '  _foo_bar-baz qux', '  _fooBarBazQux'],
    ['snake', 'fooBar2Baz HTTPServer', 'foo_bar2_baz_http_server'],
    ['snake', 'größeÄndern\nfooBar', 'größe_ändern\nfoo_bar'],
    ['kebab', 'SomeComponent.fooBar()', 'some-component.foo-bar()'],
    ['kebab', '日本語 👍 aB', '日本語 👍 a-b']
  ] as const)('%s %j', (textCase, text, expected) => expect(toCase(text, textCase)).toBe(expected))

  it('takes the selection, or the word at each cursor', () => {
    expect(after(changeCase('upper'), 'one t|wo [th]ree fo|ur')).toBe('one T|WO [TH]ree FO|UR')
    expect(after(changeCase('snake'), 'fooB|ar |bazQux')).toBe('foo_|bar |baz_qux')
    expect(after(changeCase('upper'), 'f|oo|')).toBe('F|OO|')
  })
})

describe('transpose', () => {
  it.each([
    ['a|b', 'ba|'],
    ['xab|', 'xba|'],
    ['ab|\ncd|', 'ba|\ndc|'],
    ['👩‍👩‍👧|é', 'é👩‍👩‍👧|'],
    ['a\n|b', 'a\n|b'],
    ['a|b|c', 'ba|c']
  ])('%j', (text, expected) => expect(after(transpose, text)).toBe(expected))
})

it('shrinks back through what was expanded, until the cursor moves', () => {
  const start = stateOf('f(a.b|c + 1)', [js ?? [], selectionSteps])
  const once = run(expandSelection, start)
  const twice = run(expandSelection, once)
  expect(shown(twice)).not.toBe(shown(once))
  expect(shown(run(shrinkSelection, twice))).toBe(shown(once))
  expect(shown(run(shrinkSelection, run(shrinkSelection, twice)))).toBe(shown(start))
  const moved = twice.update({ selection: { anchor: 1 } }).state
  expect(shown(run(shrinkSelection, moved))).toBe(shown(moved))
})

it('finds the regions of a level', () => {
  const text =
    'function a() {\n  if (b) {\n    c()\n  } else {\n    d({\n      e: 1\n    })\n  }\n}\nfunction f() {\n  g()\n}|'
  const state = stateOf(text, js ?? [])
  ensureSyntaxTree(state, state.doc.length, 5000)
  const parsed = state.update({}).state
  const starts = (level: number) => regionsAt(parsed, level).map(({ lineFrom }) => parsed.doc.lineAt(lineFrom).number)
  expect([starts(1), starts(2), starts(3), starts(4)]).toEqual([[1, 10], [2, 4], [5], []])
})
