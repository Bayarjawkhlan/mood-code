import type { Text } from '@codemirror/state'
import type { EditorConfig } from '@/lib/ipc'

export type Indent = { style: 'space' | 'tab'; size: number }

// Where the indentation of a file comes from, in the order they win.
type IndentSource = 'chosen' | 'editorConfig' | 'file' | 'settings'

export type FileIndent = { indent: Indent; source: IndentSource; tabWidth: number; ruler: number | null }

const MAX_LINES = 10_000
const TAB_WIDTH = 4
const SIZES = [2, 3, 4, 8]

export const parseIndent = (id: string | undefined): Indent | null => {
  const [, style, size] = /^(space|tab)-([1-9]\d?)$/.exec(id ?? '') ?? []
  return style === undefined ? null : { style: style === 'tab' ? 'tab' : 'space', size: Number(size) }
}

const MAX_RULERS = 8
const MAX_COLUMN = 500

export const parseRulers = (text: string) =>
  [...new Set((text.match(/\d+/g) ?? []).map(Number))]
    .filter((column) => column > 0 && column <= MAX_COLUMN)
    .slice(0, MAX_RULERS)

const indentId = ({ style, size }: Indent) => `${style}-${size}`

export const isSameIndent = (a: FileIndent, b: FileIndent) =>
  indentId(a.indent) === indentId(b.indent) && a.source === b.source && a.tabWidth === b.tabWidth && a.ruler === b.ruler

const leading = (line: string) => /^[\t ]*/.exec(line)?.[0] ?? ''

export const columnsOf = (space: string, tabWidth: number) => {
  let columns = 0
  for (const char of space) columns += char === '\t' ? tabWidth - (columns % tabWidth) : 1
  return columns
}

export const indentText = (columns: number, { style, size }: Indent) =>
  style === 'space' ? ' '.repeat(columns) : '\t'.repeat(Math.floor(columns / size)) + ' '.repeat(columns % size)

// Counts how far each line moves from the one above it. A step of one is a comment's ` *`, not an indentation.
export const detectIndent = (lines: Iterable<string>): Indent | null => {
  const steps = new Map<number, number>()
  let tabs = 0
  let spaces = 0
  let before = 0
  let count = 0
  for (const line of lines) {
    if (count++ >= MAX_LINES) break
    if (line.trim() === '') continue
    const space = leading(line)
    if (space.startsWith('\t')) tabs++
    else if (space.length > 1) spaces++
    if (space.includes('\t')) continue
    const step = Math.abs(space.length - before)
    before = space.length
    if (SIZES.includes(step)) steps.set(step, (steps.get(step) ?? 0) + 1)
  }
  if (tabs > spaces) return { style: 'tab', size: TAB_WIDTH }
  const [best] = [...steps].toSorted(([a, x], [b, y]) => y - x || a - b)
  return best ? { style: 'space', size: best[0] } : null
}

export const resolveIndent = (
  chosen: Indent | null,
  config: EditorConfig | null,
  detected: Indent | null,
  setting: Indent
): FileIndent => {
  const ruler = config?.maxLineLength ?? null
  const from = (indent: Indent, source: IndentSource): FileIndent => ({
    indent,
    source,
    tabWidth: indent.style === 'tab' ? indent.size : (config?.tabWidth ?? indent.size),
    ruler
  })
  if (chosen) return from(chosen, 'chosen')
  const own = detected ?? setting
  if (config && (config.indentStyle !== null || config.indentSize !== null)) {
    const style = config.indentStyle ?? own.style
    const size =
      config.indentSize ?? config.tabWidth ?? (own.style === style ? own.size : style === 'tab' ? TAB_WIDTH : 2)
    return from({ style, size }, 'editorConfig')
  }
  return detected ? from(detected, 'file') : from(setting, 'settings')
}

// Levels go to the new size; what a line is moved in beyond its level, to line up with something, stays.
export const rescaled = (columns: number, from: number, to: number) =>
  Math.floor(columns / from) * to + (columns % from)

export const convertIndent = (doc: Text, { indent, tabWidth }: FileIndent) => {
  const written = detectIndent(doc.iterLines())
  if (!written) return []
  const width = written.style === 'tab' ? tabWidth : written.size
  const changes: Array<{ from: number; to: number; insert: string }> = []
  for (let number = 1; number <= doc.lines; number++) {
    const line = doc.line(number)
    const space = leading(line.text)
    if (space === '') continue
    const insert = indentText(rescaled(columnsOf(space, width), width, indent.size), indent)
    if (insert !== space) changes.push({ from: line.from, to: line.from + space.length, insert })
  }
  return changes
}
