import { expect, it } from 'vitest'
import { mayTakeFocus } from './page-focus'

const press = {
  now: 10_000,
  lastKey: null,
  lastKeyAt: Number.NEGATIVE_INFINITY,
  isOver: true,
  movedAt: 9_000,
  isActive: true
}

it('gives a page the focus after a press in it or a Tab into it', () => {
  expect(mayTakeFocus(press)).toBe(true)
  expect(mayTakeFocus({ ...press, isOver: false, isActive: false, lastKey: 'Tab', lastKeyAt: 9_900 })).toBe(true)
})

it('refuses a page that takes the focus by itself', () => {
  expect(mayTakeFocus({ ...press, isActive: false })).toBe(false)
  expect(mayTakeFocus({ ...press, isOver: false })).toBe(false)
})

it('refuses it while the person types with the pointer resting on the page', () => {
  expect(mayTakeFocus({ ...press, lastKey: 'a', lastKeyAt: 9_800 })).toBe(false)
  expect(mayTakeFocus({ ...press, lastKey: 'a', lastKeyAt: 9_800, movedAt: 9_900 })).toBe(true)
})
