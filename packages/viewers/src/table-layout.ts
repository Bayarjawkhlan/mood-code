import type { Cell } from './types'

const [MIN_WIDTH, MAX_WIDTH] = [8, 44]

// Room for the padding and the sort arrow, in characters.
const EXTRA = 4

export type CellPlace = { row: number; column: number }

type Span = { top: number; bottom: number; left: number; right: number }

export const columnWidths = (columns: ReadonlyArray<string>, sample: ReadonlyArray<ReadonlyArray<Cell>>) =>
  columns.map((title, index) => {
    const longest = sample.reduce((most, row) => Math.max(most, row[index]?.length ?? 0), title.length)
    return Math.min(Math.max(longest + EXTRA, MIN_WIDTH), MAX_WIDTH)
  })

export const spanOf = (a: CellPlace, b: CellPlace): Span => ({
  top: Math.min(a.row, b.row),
  bottom: Math.max(a.row, b.row),
  left: Math.min(a.column, b.column),
  right: Math.max(a.column, b.column)
})

const quoted = (text: string) => (/[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)

// One cell as it is; more of them the way spreadsheets paste.
export const rangeText = (
  { top, bottom, left, right }: Span,
  rowAt: (index: number) => ReadonlyArray<Cell> | null
): string => {
  if (top === bottom && left === right) return rowAt(top)?.[left] ?? ''
  const lines: Array<string> = []
  for (let index = top; index <= bottom; index++) {
    const row = rowAt(index)
    if (!row) continue
    lines.push(Array.from({ length: right - left + 1 }, (_, at) => quoted(row[left + at] ?? '')).join('\t'))
  }
  return lines.join('\n')
}
