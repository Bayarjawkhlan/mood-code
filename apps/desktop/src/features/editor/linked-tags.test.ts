import '@/lib/page-stub'
import { history, undo } from '@codemirror/commands'
import { ensureSyntaxTree } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { EditorSelection, EditorState } from '@codemirror/state'
import type { TransactionSpec } from '@codemirror/state'
import { expect, it } from 'vitest'
import { linkedTags } from './linked-tags'

const load = (name: string) => languages.find((language) => language.name === name)?.load()

const html = await load('HTML')
const tsx = await load('TSX')

const stateOf = (text: string, language = html) => {
  const parts = text.split('|')
  const cursors = parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('').length)
  const state = EditorState.create({
    doc: parts.join(''),
    extensions: [language ?? [], history(), linkedTags, EditorState.allowMultipleSelections.of(true)]
  })
  ensureSyntaxTree(state, state.doc.length, 5000)
  return state
    .update({})
    .state.update({ selection: EditorSelection.create(cursors.map((at) => EditorSelection.cursor(at))) }).state
}

const type = (state: EditorState, text: string, userEvent = 'input.type') =>
  [...text].reduce((before, char) => before.update({ ...before.replaceSelection(char), userEvent }).state, state)

const backspace = (state: EditorState) => {
  const spec: TransactionSpec = state.changeByRange((range) => ({
    changes: { from: range.head - 1, to: range.head },
    range: EditorSelection.cursor(range.head - 1)
  }))
  return state.update({ ...spec, userEvent: 'delete.backward' }).state
}

const textOf = (state: EditorState) => state.doc.toString()

it('renames the closing tag with the opening one, through an empty name', () => {
  let state = stateOf('<p>\n  <div| class="a"><i>x</i></div>\n</p>')
  for (let count = 0; count < 3; count++) state = backspace(state)
  expect(textOf(state)).toBe('<p>\n  < class="a"><i>x</i></>\n</p>')
  state = type(state, 'section')
  expect(textOf(state)).toBe('<p>\n  <section class="a"><i>x</i></section>\n</p>')
  expect(state.selection.main.head).toBe('<p>\n  <section'.length)
})

it('works from the closing tag, and is one undo step', () => {
  const state = type(stateOf('<h1>日本</h1|>'), '2')
  expect(textOf(state)).toBe('<h12>日本</h12>')
  let undone = state
  undo({ state, dispatch: (transaction) => (undone = transaction.state) })
  expect(textOf(undone)).toBe('<h1>日本</h1>')
})

it('knows JSX names with dots, and several cursors', () => {
  expect(textOf(type(stateOf('x = <A.B| c={1}>t</A.B>', tsx), 'c'))).toBe('x = <A.Bc c={1}>t</A.Bc>')
  expect(textOf(type(stateOf('<a|></a><b|></b>'), 'x'))).toBe('<ax></ax><bx></bx>')
  expect(textOf(type(stateOf('<a|></a|>'), 'x'))).toBe('<ax></ax>')
})

it('leaves the other tag alone after the name, for another name, and while an input method writes', () => {
  expect(textOf(type(stateOf('<div|></div>'), ' id'))).toBe('<div id></div>')
  expect(textOf(type(stateOf('<a |b></a>'), 'x'))).toBe('<a xb></a>')
  expect(textOf(type(stateOf('<a|><b></a>'), 'x', 'input.type.compose'))).toBe('<ax><b></a>')
  expect(textOf(type(stateOf('x = a <b|> c', tsx), 'x'))).toBe('x = a <bx> c')
})
