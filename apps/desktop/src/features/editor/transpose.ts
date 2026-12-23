import { EditorSelection, findClusterBreak } from '@codemirror/state'
import type { StateCommand } from '@codemirror/state'

// CodeMirror's own command carries the last character of a line over to the next one.
export const transpose: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false
  const changes: Array<{ from: number; to: number; insert: string }> = []
  const ranges = state.selection.ranges.map((range) => {
    const line = state.doc.lineAt(range.head)
    if (!range.empty || range.head === line.from) return range
    const at = range.head - line.from
    const middle = range.head === line.to ? findClusterBreak(line.text, at, false) : at
    const from = findClusterBreak(line.text, middle, false)
    const to = findClusterBreak(line.text, middle, true)
    const isTaken = line.from + from < (changes.at(-1)?.to ?? 0)
    if (from === middle || to === middle || isTaken) return range
    const insert = line.text.slice(middle, to) + line.text.slice(from, middle)
    changes.push({ from: line.from + from, to: line.from + to, insert })
    return EditorSelection.cursor(line.from + to)
  })
  if (changes.length === 0) return false
  dispatch(
    state.update({
      changes,
      selection: EditorSelection.create(ranges, state.selection.mainIndex),
      scrollIntoView: true,
      userEvent: 'move.character'
    })
  )
  return true
}
