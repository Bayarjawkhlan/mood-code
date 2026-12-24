import { expect, test } from 'vitest'
import { parseGoTo, rankedFiles, rankedNames } from './go-to'

test('a query says what to go to', () => {
  expect(parseGoTo('cart')).toEqual({ mode: 'files', text: 'cart', place: null })
  expect(parseGoTo('cart.ts:120')).toEqual({ mode: 'files', text: 'cart.ts', place: { line: 120, column: 1 } })
  expect(parseGoTo('./src/cart.ts:12:5:')).toEqual({
    mode: 'files',
    text: 'src/cart.ts',
    place: { line: 12, column: 5 }
  })
  expect(parseGoTo('src/cart.ts(12,5)')).toEqual({ mode: 'files', text: 'src/cart.ts', place: { line: 12, column: 5 } })
  expect(parseGoTo('cart.ts:')).toEqual({ mode: 'files', text: 'cart.ts', place: null })
  expect(parseGoTo(':120')).toEqual({ mode: 'line', place: { line: 120, column: 1 } })
  expect(parseGoTo(':')).toEqual({ mode: 'line', place: null })
  expect(parseGoTo(':0')).toEqual({ mode: 'line', place: null })
  expect(parseGoTo('@ add')).toEqual({ mode: 'symbols', text: 'add' })
  expect(parseGoTo('#useCart')).toEqual({ mode: 'project', text: 'useCart' })
})

test('a file name beats its folder, and a recent file its neighbours', () => {
  const files = ['cart/other/long/name.ts', 'src/cart.ts', 'src/cart.test.ts', 'readme.md']
  expect(rankedFiles(files, [], 'cart', 10)).toEqual(['src/cart.ts', 'src/cart.test.ts', 'cart/other/long/name.ts'])
  expect(rankedFiles(files, ['src/cart.test.ts'], 'cart', 1)).toEqual(['src/cart.test.ts'])
})

test('names that start with the query come first', () => {
  const items = ['addToCart', 'cartTotal', 'chart'].map((name) => ({ name }))
  expect(rankedNames(items, 'cart').map(({ name }) => name)).toEqual(['cartTotal', 'addToCart', 'chart'])
})
