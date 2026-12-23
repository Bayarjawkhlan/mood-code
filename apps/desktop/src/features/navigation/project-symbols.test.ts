import { expect, test, vi } from 'vitest'
import type { ProjectSymbol } from './project-symbols'

vi.mock('@/features/editor/buffers', () => ({ unsavedTexts: () => [] }))
vi.mock('@/features/language-server/utils', () => ({ projectSymbolRequests: () => [] }))
vi.mock('@/lib/ipc', () => ({ ipc: {} }))

const { withServerSymbols } = await import('./project-symbols')

const symbol = (path: string, name: string, line: number): ProjectSymbol => ({
  path,
  name,
  kind: 'function',
  line,
  column: 0,
  length: 0,
  container: null
})

test('what a server adds is listed once and in its place', () => {
  const known = [symbol('/p/a.ts', 'cart', 12), symbol('/p/a.ts', 'addToCart', 40)]
  const same = [symbol('/p/a.ts', 'cart', 10)]
  expect(withServerSymbols(known, same, 'cart')).toBe(known)
  const more = [...same, symbol('/p/b.ts', 'cartTotal', 1), symbol('/p/a.ts', 'cart', 90)]
  expect(withServerSymbols(known, more, 'cart').map(({ name, line }) => `${name} ${line}`)).toEqual([
    'cart 12',
    'cart 90',
    'cartTotal 1',
    'addToCart 40'
  ])
})
