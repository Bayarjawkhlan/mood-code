import { COLUMN_LIMIT, PAGE_ROWS, ROW_LIMIT } from './constants'
import type { Cell, TablePage, TableQuery, TableSource } from './types'

const DELIMITERS = [',', ';', '\t', '|']

const firstRecord = (text: string) => {
  let isQuoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '"') isQuoted = !isQuoted
    else if (!isQuoted && (char === '\n' || char === '\r')) return text.slice(0, index)
  }
  return text
}

// Excel writes `;` where a comma is the decimal sign, and still calls the file .csv.
export const delimiterOf = (text: string) => {
  const line = firstRecord(text).replace(/"[^"]*"/g, '')
  const counts = DELIMITERS.map((delimiter) => line.split(delimiter).length - 1)
  const most = Math.max(...counts)
  return most === 0 ? ',' : (DELIMITERS[counts.indexOf(most)] ?? ',')
}

type Parsed = { records: Array<Array<string>>; isCut: boolean }

export const parseDelimited = (raw: string, delimiter: string, maxRecords = Number.POSITIVE_INFINITY): Parsed => {
  const text = raw.startsWith('\uFEFF') ? raw.slice(1) : raw
  const records: Array<Array<string>> = []
  let record: Array<string> = []
  let index = 0

  const endRecord = () => {
    const isBlank = record.length === 1 && record[0] === ''
    if (!isBlank) records.push(record)
    record = []
  }

  while (index < text.length) {
    if (records.length >= maxRecords) return { records, isCut: true }
    let field = ''
    if (text[index] === '"') {
      index++
      for (;;) {
        const quote = text.indexOf('"', index)
        if (quote === -1) {
          field += text.slice(index)
          index = text.length
          break
        }
        field += text.slice(index, quote)
        index = quote + 1
        if (text[index] !== '"') break
        field += '"'
        index++
      }
    }
    const start = index
    while (index < text.length && text[index] !== delimiter && text[index] !== '\n' && text[index] !== '\r') index++
    record.push(field + text.slice(start, index))
    if (index >= text.length) break
    if (text[index] === delimiter) {
      index++
      if (index === text.length) record.push('')
      continue
    }
    if (text[index] === '\r' && text[index + 1] === '\n') index++
    index++
    endRecord()
  }
  if (record.length > 0) endRecord()
  return { records, isCut: false }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

const numberIn = (cell: Cell) => {
  if (cell === null || cell.trim() === '') return null
  const number = Number(cell)
  return Number.isNaN(number) ? null : number
}

// Empty cells come last in both directions, so sorting never starts with a page of nothing.
export const compareCells = (a: Cell, b: Cell, isDescending: boolean) => {
  const [isEmptyA, isEmptyB] = [a === null || a === '', b === null || b === '']
  if (isEmptyA || isEmptyB) return Number(isEmptyA) - Number(isEmptyB)
  const [numberA, numberB] = [numberIn(a), numberIn(b)]
  const order = numberA !== null && numberB !== null ? numberA - numberB : collator.compare(a ?? '', b ?? '')
  return isDescending ? -order : order
}

export const arrangeRows = (rows: ReadonlyArray<ReadonlyArray<Cell>>, { search, sort }: Omit<TableQuery, 'offset'>) => {
  const wanted = search.trim().toLowerCase()
  const found =
    wanted === ''
      ? rows
      : rows.filter((row) => row.some((cell) => cell !== null && cell.toLowerCase().includes(wanted)))
  if (sort === null) return found
  const { column, isDescending } = sort
  return found.toSorted((a, b) => compareCells(a[column] ?? null, b[column] ?? null, isDescending))
}

export const delimitedSource = (text: string, delimiter = delimiterOf(text)): TableSource => {
  const { records, isCut } = parseDelimited(text, delimiter, ROW_LIMIT + 1)
  const [header = [], ...rows] = records
  const width = Math.min(
    rows.reduce((widest, row) => Math.max(widest, row.length), header.length),
    COLUMN_LIMIT
  )
  const columns = Array.from({ length: width }, (_, index) => header[index] ?? '')
  let arranged: { key: string; rows: ReadonlyArray<ReadonlyArray<Cell>> } | null = null
  const load = (query: TableQuery): Promise<TablePage> => {
    const key = JSON.stringify([query.search, query.sort])
    if (arranged?.key !== key) arranged = { key, rows: arrangeRows(rows, query) }
    const page = arranged.rows.slice(query.offset, query.offset + PAGE_ROWS)
    return Promise.resolve({
      rows: page,
      total: arranged.rows.length,
      hasMore: query.offset + PAGE_ROWS < arranged.rows.length
    })
  }
  return { columns, isCut, load }
}
