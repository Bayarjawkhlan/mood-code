import { foldEffect, foldable, foldedRanges, forceParsing } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

const PARSE_MS = 1000

type Region = { from: number; to: number; lineFrom: number }

export const regionsAt = (state: EditorState, level: number) => {
  const regions: Array<Region> = []
  const open: Array<number> = []
  for (let number = 1; number <= state.doc.lines; number++) {
    const line = state.doc.line(number)
    const range = foldable(state, line.from, line.to)
    if (!range) continue
    while (open.length > 0 && (open.at(-1) ?? 0) <= range.from) open.pop()
    open.push(range.to)
    if (open.length === level) regions.push({ ...range, lineFrom: line.from })
  }
  return regions
}

// As in VS Code, what the cursor is in stays open.
export const foldToLevel = (level: number) => (view: EditorView) => {
  forceParsing(view, view.state.doc.length, PARSE_MS)
  const { state } = view
  const folded = new Set<string>()
  foldedRanges(state).between(0, state.doc.length, (from, to) => void folded.add(`${from} ${to}`))
  const effects = regionsAt(state, level)
    .filter(({ from, to, lineFrom }) => {
      const end = state.doc.lineAt(to).to
      const holdsCursor = state.selection.ranges.some((range) => range.from <= end && range.to >= lineFrom)
      return !holdsCursor && !folded.has(`${from} ${to}`)
    })
    .map(({ from, to }) => foldEffect.of({ from, to }))
  if (effects.length > 0) view.dispatch({ effects })
  return effects.length > 0
}
