import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { tidyChanges } from './tidy'

const tidy = (text: string, trimTrailingSpaces: boolean, finalNewline: boolean) => {
  const state = EditorState.create({ doc: text })
  return state.update({ changes: tidyChanges(state.doc, { trimTrailingSpaces, finalNewline }) }).state.doc.toString()
}

describe('tidyChanges', () => {
  it('takes spaces and tabs off the ends of lines only', () => {
    expect(tidy('  a \t\n\t\nb  c\n  ', true, false)).toBe('  a\n\nb  c\n')
  })

  it('adds a line break only where one is missing', () => {
    expect(tidy('a', false, true)).toBe('a\n')
    expect(tidy('a\n', false, true)).toBe('a\n')
    expect(tidy('', false, true)).toBe('')
    expect(tidy('a\n  ', true, true)).toBe('a\n')
    expect(tidy('a ', true, true)).toBe('a\n')
  })

  it('does nothing when nothing is asked', () => {
    expect(tidy('a \nb', false, false)).toBe('a \nb')
  })
})
