import { describe, expect, it } from 'vitest'
import { arrangeRows, compareCells, delimitedSource, delimiterOf, parseDelimited } from './delimited'

const parsed = (text: string, delimiter = ',') => parseDelimited(text, delimiter).records

describe('parseDelimited', () => {
  it('reads quotes, doubled quotes, and line breaks and commas inside them', () => {
    expect(parsed('a,"b,1","say ""hi""","two\nlines"\nc,d,e,f')).toEqual([
      ['a', 'b,1', 'say "hi"', 'two\nlines'],
      ['c', 'd', 'e', 'f']
    ])
  })

  it('takes every kind of line end and drops blank lines and the byte order mark', () => {
    expect(parsed('\uFEFFa,b\r\n1,2\r\r3,4\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4']
    ])
  })

  it('keeps empty fields, also at the end', () => {
    expect(parsed('a,,c\n,,\nx,')).toEqual([
      ['a', '', 'c'],
      ['', '', ''],
      ['x', '']
    ])
  })

  it('ends with an open quote instead of losing the text', () => {
    expect(parsed('a,"never closed\nb')).toEqual([['a', 'never closed\nb']])
  })

  it('stops at the limit and says so', () => {
    expect(parseDelimited('1\n2\n3', ',', 2)).toEqual({ records: [['1'], ['2']], isCut: true })
    expect(parseDelimited('1\n2\n', ',', 2).isCut).toBe(false)
  })
})

describe('delimiterOf', () => {
  it('looks at the first record outside quotes', () => {
    expect(delimiterOf('a;b;"x,y,z,w"\n1,5;2;3')).toBe(';')
    expect(delimiterOf('a\tb')).toBe('\t')
    expect(delimiterOf('one column')).toBe(',')
  })
})

describe('arrangeRows', () => {
  const rows = [
    ['10', 'b'],
    ['9', 'A'],
    ['', 'c'],
    ['x', 'Ab']
  ]

  it('sorts numbers as numbers and keeps empty cells last both ways', () => {
    const column = (isDescending: boolean) =>
      arrangeRows(rows, { search: '', sort: { column: 0, isDescending } }).map((row) => row[0])
    expect(column(false)).toEqual(['9', '10', 'x', ''])
    expect(column(true)).toEqual(['x', '10', '9', ''])
  })

  it('searches every cell whatever its case', () => {
    expect(arrangeRows(rows, { search: ' a ', sort: null })).toEqual([
      ['9', 'A'],
      ['x', 'Ab']
    ])
  })

  it('treats null like an empty cell', () => {
    expect(compareCells(null, '1', true)).toBeGreaterThan(0)
  })
})

describe('delimitedSource', () => {
  it('gives short rows and a missing header a column each', async () => {
    const source = delimitedSource('a,b\n1,2,3\n4')
    expect(source.columns).toEqual(['a', 'b', ''])
    await expect(source.load({ offset: 0, search: '', sort: null })).resolves.toEqual({
      rows: [['1', '2', '3'], ['4']],
      total: 2,
      hasMore: false
    })
  })
})
