import { expect, it } from 'vitest'
import { keepPlace } from './keep-place'

const VIEW_TOP = 100

const thread = (blockTop: number, scrollTop: number) => {
  let height = 240
  const scroller = { scrollTop, scrollHeight: 5000, getBoundingClientRect: () => ({ top: VIEW_TOP, height: 800 }) }
  const block = {
    getBoundingClientRect: () => {
      const top = VIEW_TOP + blockTop - scroller.scrollTop
      return { top, bottom: top + height }
    }
  }
  const grow = (isPinned: boolean) => {
    keepPlace(scroller as HTMLElement, isPinned, block as Element, () => {
      height = 600
    })
    return scroller.scrollTop
  }
  return { grow }
}

it('moves the view with a page above it, and not with one in it', () => {
  expect(thread(0, 1000).grow(false)).toBe(1360)
  expect(thread(900, 1000).grow(false)).toBe(1360)
  expect(thread(1100, 1000).grow(false)).toBe(1000)
})

it('stays at the bottom of a thread that follows it', () => {
  expect(thread(900, 1000).grow(true)).toBe(5000)
})
