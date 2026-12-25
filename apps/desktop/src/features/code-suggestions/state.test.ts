import { closeBrackets, insertBracket } from '@codemirror/autocomplete'
import { history, undo } from '@codemirror/commands'
import { EditorSelection, EditorState } from '@codemirror/state'
import type { Transaction } from '@codemirror/state'
import { expect, it } from 'vitest'
import { acceptance, showSuggestion, shownSuggestion } from './state'

const stateOf = (text: string, suggestion: string) => {
  const [before = '', after = ''] = text.split('|')
  const pos = before.length
  return EditorState.create({
    doc: before + after,
    selection: { anchor: pos },
    extensions: [shownSuggestion, history(), closeBrackets(), EditorState.allowMultipleSelections.of(true)]
  }).update({ effects: showSuggestion.of({ pos, text: suggestion }) }).state
}

const type = (state: EditorState, text: string) =>
  [...text].reduce(
    (before, char) =>
      (insertBracket(before, char) ?? before.update({ ...before.replaceSelection(char), userEvent: 'input.type' }))
        .state,
    state
  )

const accept = (state: EditorState, part: 'all' | 'word') => state.update(acceptance(state, part) ?? {}).state

const undone = (state: EditorState) => {
  let next = state
  undo({ state, dispatch: (transaction: Transaction) => void (next = transaction.state) })
  return next
}

const shownIn = (state: EditorState) => state.field(shownSuggestion)?.text ?? null

it('keeps the rest while its letters are typed, and goes with any other', () => {
  const state = stateOf('const a = |;', 'one(1)')
  expect(shownIn(type(state, 'on'))).toBe('e(1)')
  expect(shownIn(type(state, 'on('))).toBeNull()
  expect(shownIn(type(state, 'one(1'))).toBeNull()
  expect(shownIn(type(state, 'x'))).toBeNull()
})

it('does not double the bracket the editor closed', () => {
  const state = type(stateOf('one|', '(1, 2)'), '(')
  expect(state.doc.toString()).toBe('one()')
  expect(accept(state, 'all').doc.toString()).toBe('one(1, 2)')
})

it('goes when the cursor moves, a selection starts or the text changes elsewhere', () => {
  const state = stateOf('a |b', 'one')
  expect(shownIn(state.update({ selection: { anchor: 0 } }).state)).toBeNull()
  expect(shownIn(state.update({ selection: { anchor: 2, head: 3 } }).state)).toBeNull()
  const two = EditorSelection.create([EditorSelection.cursor(2), EditorSelection.cursor(0)])
  expect(shownIn(state.update({ selection: two }).state)).toBeNull()
  expect(shownIn(state.update({ changes: { from: 0, insert: 'x' } }).state)).toBeNull()
  expect(shownIn(state.update({ selection: { anchor: 2 } }).state)).toBe('one')
})

it('takes all of it in one undo step, apart from what was typed before', () => {
  const typed = stateOf('|', 'xone {\n  two\n}')
  const state = accept(type(typed, 'x'), 'all')
  expect(state.doc.toString()).toBe('xone {\n  two\n}')
  expect(state.selection.main.head).toBe(state.doc.length)
  expect(shownIn(state)).toBeNull()
  const before = undone(type(state, ';'))
  expect(before.doc.toString()).toBe('xone {\n  two\n}')
  expect(undone(before).doc.toString()).toBe('x')
})

it('takes one word and keeps the rest', () => {
  const state = accept(stateOf('|', 'foo.bar'), 'word')
  expect(state.doc.toString()).toBe('foo')
  expect(shownIn(state)).toBe('.bar')
  expect(accept(accept(state, 'word'), 'word').doc.toString()).toBe('foo.bar')
  expect(undone(state).doc.toString()).toBe('')
})

it('takes nothing without a suggestion or in a file for reading', () => {
  expect(acceptance(EditorState.create({ extensions: shownSuggestion }), 'all')).toBeNull()
  const locked = EditorState.create({ extensions: [shownSuggestion, EditorState.readOnly.of(true)] })
  const shown = locked.update({ effects: showSuggestion.of({ pos: 0, text: 'x' }) }).state
  expect(acceptance(shown, 'all')).toBeNull()
})
