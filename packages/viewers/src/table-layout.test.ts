import { describe, expect, it } from 'vitest'
import { columnWidths, rangeText, spanOf } from './table-layout'

const ROWS = [
  ['a', 'b\tc', null],
  ['1', 'say "x"', '3']
]

const rowAt = (index: number) => ROWS[index] ?? null

describe('rangeText', () => {
  it('copies one cell as it is', () => {
    expect(rangeText(spanOf({ row: 0, column: 1 }, { row: 0, column: 1 }), rowAt)).toBe('b\tc')
  })

  it('copies a range in either direction, quoted where a tab would split a cell', () => {
    expect(rangeText(spanOf({ row: 1, column: 2 }, { row: 0, column: 0 }), rowAt)).toBe(
      'a\t"b\tc"\t\n1\t"say ""x"""\t3'
    )
  })

  it('leaves out rows that are not loaded', () => {
    expect(rangeText(spanOf({ row: 1, column: 0 }, { row: 5, column: 0 }), rowAt)).toBe('1')
  })
})

describe('columnWidths', () => {
  it('fits the longest cell between the limits', () => {
    expect(columnWidths(['id', 'text', 'x'], [['1', 'y'.repeat(100), 'z'.repeat(12)]])).toEqual([8, 44, 16])
  })
})
