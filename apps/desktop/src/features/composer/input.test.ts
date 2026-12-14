import { EditorState } from '@codemirror/state'
import type { StateCommand, Transaction } from '@codemirror/state'
import { describe, expect, it, vi } from 'vitest'
import { enterKey } from './input'

const press = (state: EditorState, command: StateCommand) => {
  let next = state
  const handled = command({ state, dispatch: (transaction: Transaction) => (next = transaction.state) })
  return { handled, state: next }
}

const type = (state: EditorState, text: string, userEvent = 'input.type') => {
  const at = state.selection.main.head
  return state.update({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent }).state
}

const typeLines = (lines: Array<string>, command: StateCommand) =>
  lines.reduce((state, line, index) => {
    const typed = type(state, line)
    return index < lines.length - 1 ? press(typed, command).state : typed
  }, EditorState.create())

const newlineOnEnter = enterKey(
  () => false,
  () => true
)

const MARKERS = ['1. ', '- ', '* ', '> ', '# ']

describe('composer input: Enter never continues markdown', () => {
  it.each(MARKERS)('types %j at a line start as exactly those characters', (marker) => {
    expect(type(EditorState.create(), marker).doc.toString()).toBe(marker)
  })

  it.each(MARKERS)('adds no list, quote or heading marker on the line after %j', (marker) => {
    const { handled, state } = press(type(EditorState.create(), `${marker}item`), newlineOnEnter)
    expect(handled).toBe(true)
    expect(state.doc.toString()).toBe(`${marker}item\n`)
    expect(state.selection.main.head).toBe(state.doc.length)
  })

  it('does not number the next line or keep an indent', () => {
    const state = typeLines(['1. one', '  2. two', 'three'], newlineOnEnter)
    expect(state.doc.toString()).toBe('1. one\n  2. two\nthree')
  })

  it.each(['```', '```ts'])('keeps %j as literal text', (fence) => {
    const { state } = press(type(EditorState.create(), fence), newlineOnEnter)
    expect(state.doc.toString()).toBe(`${fence}\n`)
  })

  it('keeps pasted fences verbatim', () => {
    const pasted = 'see\n```ts\nconst a = 1\n```\n'
    expect(type(EditorState.create(), pasted, 'input.paste').doc.toString()).toBe(pasted)
  })
})

describe('composer input: Enter sends per the setting', () => {
  it('sends without touching the text when Enter is the send key', () => {
    const submit = vi.fn(() => true)
    const { handled, state } = press(
      type(EditorState.create(), '- item'),
      enterKey(() => true, submit)
    )
    expect(handled).toBe(true)
    expect(submit).toHaveBeenCalledOnce()
    expect(state.doc.toString()).toBe('- item')
  })
})
