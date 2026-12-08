import { EditorState } from '@codemirror/state'
import type { StateCommand, Transaction } from '@codemirror/state'
import { describe, expect, it, vi } from 'vitest'
import { enterKey, newlineKey } from './input'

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

describe('composer input: markdown markers stay text (AC-1)', () => {
  it.each(MARKERS)('types %j at a line start as exactly those characters', (marker) => {
    expect(type(EditorState.create(), marker).doc.toString()).toBe(marker)
  })

  it.each(MARKERS)('adds no list, quote or heading marker on the line after %j', (marker) => {
    for (const command of [newlineOnEnter, newlineKey]) {
      const { handled, state } = press(type(EditorState.create(), `${marker}item`), command)
      expect(handled).toBe(true)
      expect(state.doc.toString()).toBe(`${marker}item\n`)
      expect(state.selection.main.head).toBe(state.doc.length)
    }
  })

  it('does not number the next line or keep an indent', () => {
    const state = typeLines(['1. one', '  2. two', 'three'], newlineOnEnter)
    expect(state.doc.toString()).toBe('1. one\n  2. two\nthree')
  })

  it('leaves an empty marker line as it is on Enter', () => {
    const { state } = press(type(EditorState.create(), '- '), newlineOnEnter)
    expect(state.doc.toString()).toBe('- \n')
  })
})

describe('composer input: backticks stay text (AC-2)', () => {
  it.each(['```', '```ts'])('keeps %j as literal text on Enter and Shift+Enter', (fence) => {
    for (const command of [newlineOnEnter, newlineKey]) {
      const { state } = press(type(EditorState.create(), fence), command)
      expect(state.doc.toString()).toBe(`${fence}\n`)
      expect(type(state, 'x').doc.toString()).toBe(`${fence}\nx`)
    }
  })

  it('types a whole fenced block verbatim', () => {
    const state = typeLines(['```', 'const a = 1', '```', 'after'], newlineKey)
    expect(state.doc.toString()).toBe('```\nconst a = 1\n```\nafter')
  })

  it('keeps pasted fences verbatim', () => {
    const pasted = 'see\n```ts\nconst a = 1\n```\n'
    expect(type(EditorState.create(), pasted, 'input.paste').doc.toString()).toBe(pasted)
  })
})

describe('composer input: Enter sends per the setting (AC-3)', () => {
  it('sends without touching the text when Enter is the send key', () => {
    const submit = vi.fn(() => true)
    const { handled, state } = press(
      type(EditorState.create(), '```'),
      enterKey(() => true, submit)
    )
    expect(handled).toBe(true)
    expect(submit).toHaveBeenCalledOnce()
    expect(state.doc.toString()).toBe('```')
  })
})
