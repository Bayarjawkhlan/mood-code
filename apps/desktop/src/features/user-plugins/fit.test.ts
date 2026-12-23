import { expect, it } from 'vitest'
import { fitCount } from './fit'

it('shows every item without a menu when they fit exactly', () => {
  expect(fitCount([50, 50], 100, 28)).toBe(2)
  expect(fitCount([], 0, 28)).toBe(0)
})

it('keeps room for the menu as soon as one item does not fit', () => {
  expect(fitCount([50, 50], 99, 28)).toBe(1)
  expect(fitCount([50, 50, 50], 128, 28)).toBe(2)
  expect(fitCount([50, 50], 77, 28)).toBe(0)
  expect(fitCount([50, 50], 28, 28)).toBe(0)
})
