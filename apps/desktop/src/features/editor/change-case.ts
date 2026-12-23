import { EditorSelection } from '@codemirror/state'
import type { StateCommand } from '@codemirror/state'

export type TextCase = 'upper' | 'lower' | 'title' | 'camel' | 'snake' | 'kebab'

const NAME = /[\p{L}\p{N}\p{M}]+(?:[ \t_-]+[\p{L}\p{N}\p{M}]+)*/gu

const FIRST_LETTER = /(^|[^\p{L}\p{N}\p{M}'’])(\p{L})/gu

const wordsOf = (name: string) =>
  name
    .replace(/(\p{Ll}\p{M}*)(\p{Lu})/gu, '$1 $2')
    .replace(/([\p{Lu}\p{N}])(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[ \t_-]+/)
    .map((word) => word.toLowerCase())

const capitalized = (word: string) => word.replace(/^./u, (letter) => letter.toUpperCase())

export const toCase = (text: string, textCase: TextCase) => {
  switch (textCase) {
    case 'upper':
      return text.toUpperCase()
    case 'lower':
      return text.toLowerCase()
    case 'title':
      return text
        .toLowerCase()
        .replace(FIRST_LETTER, (_match, before: string, letter: string) => before + letter.toUpperCase())
    case 'camel':
      return text.replace(NAME, (name) =>
        wordsOf(name)
          .map((word, index) => (index === 0 ? word : capitalized(word)))
          .join('')
      )
    case 'snake':
      return text.replace(NAME, (name) => wordsOf(name).join('_'))
    case 'kebab':
      return text.replace(NAME, (name) => wordsOf(name).join('-'))
  }
}

export const changeCase =
  (textCase: TextCase): StateCommand =>
  ({ state, dispatch }) => {
    if (state.readOnly) return false
    const spans: Array<{ from: number; to: number; insert: string }> = []
    const targets = state.selection.ranges.map((range) => (range.empty ? state.wordAt(range.head) : range))
    // What is selected goes before the word around another cursor, which may hold it.
    const ordered = [...targets.filter((_, index) => !state.selection.ranges[index]?.empty), ...targets]
    for (const target of ordered) {
      if (!target || spans.some((span) => target.from < span.to && span.from < target.to)) continue
      const { from, to } = target
      spans.push({ from, to, insert: toCase(state.sliceDoc(from, to), textCase) })
    }
    const edits = spans.filter(({ from, to, insert }) => insert !== state.sliceDoc(from, to))
    if (edits.length === 0) return spans.length > 0
    const changes = state.changes(edits)
    const ranges = state.selection.ranges.map((range) => {
      const edit = edits.find(({ from, to }) => from <= range.from && range.to <= to)
      if (!edit) return range.map(changes)
      const start = changes.mapPos(edit.from, -1)
      if (range.empty) return EditorSelection.cursor(start + Math.min(range.head - edit.from, edit.insert.length))
      const end = start + edit.insert.length
      return range.anchor <= range.head ? EditorSelection.range(start, end) : EditorSelection.range(end, start)
    })
    dispatch(
      state.update({
        changes,
        selection: EditorSelection.create(ranges, state.selection.mainIndex),
        scrollIntoView: true,
        userEvent: 'input.case'
      })
    )
    return true
  }
