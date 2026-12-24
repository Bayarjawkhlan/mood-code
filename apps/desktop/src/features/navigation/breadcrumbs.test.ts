import { expect, test } from 'vitest'
import type { CodeSymbol } from '@/features/symbols/types'
import { crumbFolders, symbolLevels } from './breadcrumbs'

const symbol = (name: string, children: Array<CodeSymbol> = []): CodeSymbol => ({
  name,
  kind: 'class',
  from: 0,
  to: 9,
  nameFrom: 0,
  nameTo: 1,
  children
})

test('crumbFolders lists the folders between the project and the file', () => {
  expect(crumbFolders('/p', '/p/src/cart/cart.ts')).toEqual(['/p/src', '/p/src/cart'])
  expect(crumbFolders('/p/', '/p/a.ts')).toEqual([])
  expect(crumbFolders('/', '/etc/hosts')).toEqual(['/etc'])
})

test('symbolLevels ends with what the innermost symbol holds', () => {
  const add = symbol('add')
  const cart = symbol('Cart', [add])
  const symbols = [cart, symbol('checkout')]
  expect(symbolLevels(symbols, [])).toEqual([{ symbols, here: null }])
  expect(symbolLevels(symbols, [cart])).toEqual([
    { symbols, here: cart },
    { symbols: [add], here: null }
  ])
  expect(symbolLevels(symbols, [cart, add])).toEqual([
    { symbols, here: cart },
    { symbols: [add], here: add }
  ])
  expect(symbolLevels([], [])).toEqual([])
})
