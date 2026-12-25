import { describe, expect, it } from 'vitest'

import { columnWidths, tableAt } from './table'

describe('tableAt', () => {
  it('reads the head and the rows and says where the text goes on', () => {
    const lines = ['| Model | Usable |', '| --- | ---: |', '| A | 46 of 50 |', '| B |', '', 'After']
    expect(tableAt(lines, 0)).toEqual({
      head: ['Model', 'Usable'],
      rows: [
        ['A', '46 of 50'],
        ['B', '']
      ],
      end: 4
    })
  })

  it('keeps an escaped bar in its cell', () => {
    expect(tableAt(['a | b', '--- | ---', 'x \\| y | z'], 0)?.rows).toEqual([['x | y', 'z']])
  })

  it('leaves a line with a bar alone when no divider follows', () => {
    expect(tableAt(['cat log | grep x', 'next | line'], 0)).toBeNull()
    expect(tableAt(['a | b', '---'], 0)).toBeNull()
  })
})

describe('columnWidths', () => {
  it('follows the longest cell between a least and a most', () => {
    const [narrow, wide] = columnWidths({ head: ['#', 'Text'], rows: [['1', 'x'.repeat(200)]] })
    expect(narrow).toBe(56)
    expect(wide).toBe(220)
  })
})
