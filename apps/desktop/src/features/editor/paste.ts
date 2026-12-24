import { getIndentUnit, getIndentation, indentUnit, language, syntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import type { Line } from '@codemirror/state'
import { columnsOf, detectIndent, indentText, rescaled } from './indentation'
import type { Indent } from './indentation'

// Moving a line changes what it means here, so the cursor's column decides and not the lines above it.
const MEANT_BY_COLUMN = new Set(['python', 'cython', 'yaml', 'coffeescript', 'sass', 'haskell', 'pug', 'livescript'])
const LEFT_ALONE = new Set(['markdown'])

const OPENER = /(?:[{[(:>]|\b(?:do|then|begin))$/
const CLOSER = /^(?:[}\])]|<\/|(?:end|fi|done|esac)\b)/

const isBlank = (text: string) => text.trim() === ''

const isInTemplate = (state: EditorState, line: Line) => {
  for (let node = syntaxTree(state).resolveInner(line.from, 1); node.parent; node = node.parent)
    if (node.name === 'TemplateString' && node.from < line.from) return true
  return false
}

type Pasted = { line: Line; text: string; space: string; columns: number }

// Copying from the middle of a line loses the indentation of the first one; this is where it was.
const lostColumns = (first: string, rest: ReadonlyArray<Pasted>, unit: number) => {
  const [next] = rest
  if (!next) return 0
  const least = Math.min(...rest.map((line) => line.columns))
  const isInside = OPENER.test(first.trimEnd()) && next.columns === least && !CLOSER.test(next.text.trimStart())
  return isInside ? Math.max(least - unit, 0) : least
}

const reindent = (state: EditorState, from: number, to: number) => {
  const name = state.facet(language)?.name.toLowerCase()
  if (name === undefined || LEFT_ALONE.has(name)) return []
  const { doc, tabSize } = state
  const start = doc.lineAt(from)
  const end = doc.lineAt(to)
  const pasted: Array<Pasted> = []
  for (let number = start.number; number <= end.number; number++) {
    const line = doc.line(number)
    const text = line.text.slice(Math.max(from - line.from, 0), to - line.from)
    const [space = ''] = /^[\t ]*/.exec(text) ?? []
    if (!isBlank(text)) pasted.push({ line, text, space, columns: columnsOf(space, tabSize) })
  }
  const [first, ...rest] = pasted
  if (!first) return []
  const before = first.line.text.slice(0, Math.max(from - first.line.from, 0))
  const isWholeLine = isBlank(before)
  if (start.number === end.number && !(isWholeLine && first.space !== '')) return []

  const fileUnit = getIndentUnit(state)
  const isKept = isWholeLine && first.space !== ''
  const samples = isKept ? pasted : rest
  const written = detectIndent(samples.map((line) => line.text))
  const unit = written?.style === 'tab' ? tabSize : (written?.size ?? fileUnit)
  const base = isKept ? Math.min(...pasted.map((line) => line.columns)) : lostColumns(first.text, rest, unit)

  const ownColumns = columnsOf(/^[\t ]*/.exec(first.line.text)?.[0] ?? '', tabSize)
  const cursorColumns = columnsOf(before, tabSize)
  const wanted = MEANT_BY_COLUMN.has(name) ? cursorColumns : getIndentation(state, first.line.from)
  const target = isWholeLine ? (wanted ?? (before === '' ? null : cursorColumns)) : ownColumns
  if (target === null) return []

  const indent: Indent = { style: state.facet(indentUnit).startsWith('\t') ? 'tab' : 'space', size: fileUnit }
  const moved = isWholeLine ? pasted : rest
  return moved.flatMap(({ line, columns }) => {
    if (line !== first.line && isInTemplate(state, line)) return []
    const inner = line === first.line && !isKept ? 0 : Math.max(columns - base, 0)
    const insert = indentText(target + rescaled(inner, unit, fileUnit), indent)
    const [space = ''] = /^[\t ]*/.exec(line.text) ?? []
    return insert === space ? [] : [{ from: line.from, to: line.from + space.length, insert }]
  })
}

export const pasteIndentation = EditorState.transactionFilter.of((transaction) => {
  if (!transaction.docChanged || !transaction.isUserEvent('input.paste')) return transaction
  if (transaction.startState.selection.ranges.length !== 1) return transaction
  const inserted: Array<[from: number, to: number]> = []
  transaction.changes.iterChanges((_fromA, _toA, fromB, toB) => void inserted.push([fromB, toB]))
  const [range] = inserted
  if (!range || inserted.length !== 1) return transaction
  const changes = reindent(transaction.state, ...range)
  return changes.length > 0 ? [transaction, { changes, sequential: true }] : transaction
})
