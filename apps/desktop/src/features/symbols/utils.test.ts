import { Text } from '@codemirror/state'
import { describe, expect, test } from 'vitest'
import type { CodeSymbol } from './types'
import { flatten, offsetAt, outlineRows, placeOf, symbolsAround } from './utils'

const symbol = (name: string, from: number, to: number, children: Array<CodeSymbol> = []): CodeSymbol => ({
  name,
  kind: 'function',
  from,
  to,
  nameFrom: from,
  nameTo: from + name.length,
  children
})

const SYMBOLS = [
  symbol('Cart', 0, 50, [symbol('add', 5, 20, [symbol('inner', 8, 15)]), symbol('remove', 25, 40)]),
  symbol('checkout', 60, 90)
]

const names = (filter: string, folded: ReadonlyArray<string> = []) =>
  outlineRows(flatten(SYMBOLS), (id) => folded.includes(id), filter).map((row) => row.symbol.name)

describe('outlineRows', () => {
  test('hides what is inside a folded symbol, up to the next one beside it', () => {
    expect(names('')).toEqual(['Cart', 'add', 'inner', 'remove', 'checkout'])
    expect(names('', ['/Cart/add'])).toEqual(['Cart', 'add', 'remove', 'checkout'])
    expect(names('', ['/Cart'])).toEqual(['Cart', 'checkout'])
    expect(names('', ['/checkout'])).toEqual(['Cart', 'add', 'inner', 'remove', 'checkout'])
  })

  test('a filter keeps the symbols around a match, even folded ones', () => {
    expect(names('INNER', ['/Cart'])).toEqual(['Cart', 'add', 'inner'])
    expect(names('re')).toEqual(['Cart', 'remove'])
    expect(names('check')).toEqual(['checkout'])
    expect(names('nothing')).toEqual([])
  })
})

test('symbolsAround goes from the outside in', () => {
  expect(symbolsAround(SYMBOLS, 10).map(({ name }) => name)).toEqual(['Cart', 'add', 'inner'])
  expect(symbolsAround(SYMBOLS, 55)).toEqual([])
})

test('places and offsets', () => {
  const doc = Text.of(['one', '  two', 'three'])
  expect(placeOf(doc, symbol('two', 6, 9))).toEqual({ line: 2, column: 2, length: 3 })
  expect(offsetAt(doc, 2, 2)).toBe(6)
  expect(offsetAt(doc, 2, 90)).toBe(9)
  expect(offsetAt(doc, 90, 1)).toBe(11)
})
