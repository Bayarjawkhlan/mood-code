const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

function cellsOf(line: string): string[] {
  const inner = line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'))
}

export type Table = { head: string[]; rows: string[][]; end: number }

// The table that begins at this line, with the line after it, or null when there is none.
export function tableAt(lines: readonly string[], start: number): Table | null {
  const first = lines[start] ?? ''
  const divider = lines[start + 1] ?? ''
  if (!first.includes('|') || !divider.includes('|') || !DIVIDER.test(divider)) return null
  const head = cellsOf(first)
  if (cellsOf(divider).length !== head.length) return null
  const rows: string[][] = []
  let end = start + 2
  while ((lines[end] ?? '').includes('|')) {
    const cells = cellsOf(lines[end] ?? '')
    rows.push(head.map((_, column) => cells[column] ?? ''))
    end++
  }
  return { head, rows, end }
}

const CHAR = 8.4
const PADDING = 22

export function columnWidths({ head, rows }: Pick<Table, 'head' | 'rows'>, most = 220): number[] {
  return head.map((title, column) => {
    const longest = Math.max(title.length, ...rows.map((row) => row[column]?.length ?? 0))
    return Math.round(Math.min(most, Math.max(56, longest * CHAR + PADDING)))
  })
}
