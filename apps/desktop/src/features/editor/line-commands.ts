import { EditorSelection, Text } from '@codemirror/state'
import type { ChangeSpec, EditorState, SelectionRange, StateCommand } from '@codemirror/state'

type Lines = { first: number; last: number }

// A selection that ends before the first character of a line does not hold that line.
const linesOf = ({ doc }: EditorState, { from, to, empty }: SelectionRange): Lines => {
  const first = doc.lineAt(from).number
  const end = doc.lineAt(to)
  return { first, last: !empty && end.number > first && end.from === to ? end.number - 1 : end.number }
}

const merged = (blocks: ReadonlyArray<Lines>) => {
  const result: Array<Lines> = []
  for (const block of blocks) {
    const before = result.at(-1)
    if (before && block.first <= before.last) before.last = Math.max(before.last, block.last)
    else result.push({ ...block })
  }
  return result
}

const joinChanges = ({ doc }: EditorState, { first, last }: Lines) => {
  const changes: Array<{ from: number; to: number; insert: string }> = []
  let end: number | null = null
  for (let number = first; number <= last; number++) {
    const line = doc.line(number)
    if (line.text.trim() === '') continue
    const indent = line.text.length - line.text.trimStart().length
    if (end !== null) changes.push({ from: end, to: line.from + indent, insert: ' ' })
    else if (number > first) changes.push({ from: doc.line(first).from, to: line.from, insert: '' })
    end = line.from + line.text.trimEnd().length
  }
  const to = doc.line(last).to
  if (end === null) changes.push({ from: doc.line(first).from, to, insert: '' })
  else if (doc.lineAt(end).number < last) changes.push({ from: end, to, insert: '' })
  return changes
}

export const joinLines: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false
  const { doc, selection } = state
  const blocks = merged(
    selection.ranges.map((range) => {
      const { first, last } = linesOf(state, range)
      return { first, last: first === last ? Math.min(last + 1, doc.lines) : last }
    })
  ).filter(({ first, last }) => last > first)
  if (blocks.length === 0) return false
  const joins = blocks.map((block) => ({ ...block, changes: joinChanges(state, block) }))
  const changes = state.changes(joins.flatMap((join) => join.changes))
  const ranges = selection.ranges.map((range) => {
    if (!range.empty) return range.map(changes, -1)
    const { number } = doc.lineAt(range.head)
    const gap = joins
      .find(({ first, last }) => first <= number && number <= last)
      ?.changes.find((change) => change.to > doc.line(number).to)
    return EditorSelection.cursor(changes.mapPos(gap?.from ?? range.head, -1))
  })
  dispatch(
    state.update({
      changes,
      selection: EditorSelection.create(ranges, selection.mainIndex),
      scrollIntoView: true,
      userEvent: 'input.lines'
    })
  )
  return true
}

const wholeText = ({ doc }: EditorState): Lines => ({
  first: 1,
  last: doc.lines > 1 && doc.line(doc.lines).length === 0 ? doc.lines - 1 : doc.lines
})

const rewriteLines =
  (rewrite: (lines: Array<string>) => Array<string>): StateCommand =>
  ({ state, dispatch }) => {
    if (state.readOnly) return false
    const { doc, selection } = state
    const isAll = selection.ranges.every((range) => range.empty)
    const blocks = isAll ? [wholeText(state)] : merged(selection.ranges.map((range) => linesOf(state, range)))
    const changes: Array<ChangeSpec> = []
    const written = blocks
      .filter(({ first, last }) => last > first)
      .map((block) => {
        const { from } = doc.line(block.first)
        const { to } = doc.line(block.last)
        const lines = doc.sliceString(from, to).split('\n')
        const next = rewrite(lines)
        if (next.length !== lines.length || next.some((line, index) => line !== lines[index]))
          changes.push({ from, to, insert: Text.of(next) })
        return { ...block, from, to }
      })
    if (written.length === 0) return false
    if (changes.length === 0) return true
    const change = state.changes(changes)
    const after = change.apply(doc)
    const placeOf = (pos: number) => {
      const block = written.find(({ from, to }) => from <= pos && pos <= to)
      if (!block) return change.mapPos(pos)
      const line = doc.lineAt(pos)
      const top = after.lineAt(change.mapPos(block.from, -1)).number
      const end = after.lineAt(change.mapPos(block.to, 1)).number
      const target = after.line(Math.min(top + line.number - block.first, end))
      return Math.min(target.from + pos - line.from, target.to)
    }
    const ranges = selection.ranges.map((range) => {
      const block = written.find(({ from, to }) => from <= range.from && range.to <= to + 1)
      if (range.empty || !block) return EditorSelection.range(placeOf(range.anchor), placeOf(range.head))
      const from = change.mapPos(block.from, -1)
      const to = change.mapPos(block.to, 1)
      return range.anchor <= range.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from)
    })
    dispatch(
      state.update({
        changes: change,
        selection: EditorSelection.create(ranges, selection.mainIndex),
        scrollIntoView: true,
        userEvent: 'input.lines'
      })
    )
    return true
  }

const collator = new Intl.Collator('en')

export const sortLinesUp = rewriteLines((lines) => lines.toSorted(collator.compare))

export const sortLinesDown = rewriteLines((lines) => lines.toSorted((a, b) => collator.compare(b, a)))

export const uniqueLines = rewriteLines((lines) => [...new Set(lines)])
