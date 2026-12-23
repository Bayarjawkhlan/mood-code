import { createContext } from 'react'

export const scrollerOf = (element: Element): HTMLElement | null => {
  for (let parent = element.parentElement; parent; parent = parent.parentElement)
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  return null
}

// Runs `change`, which gives `block` another height at once, without moving what the person reads.
export const keepPlace = (scroller: HTMLElement | null, isPinned: boolean, block: Element, change: () => void) => {
  if (!scroller) return change()
  const { top, bottom: before } = block.getBoundingClientRect()
  const view = scroller.getBoundingClientRect()
  // A block that starts above the view and ends in its upper half: the person reads what comes after it.
  const isAbove = top < view.top && before <= view.top + view.height / 2
  change()
  if (isPinned) scroller.scrollTop = scroller.scrollHeight
  else if (isAbove) scroller.scrollTop += block.getBoundingClientRect().bottom - before
}

export type KeepPlace = (block: Element, change: () => void) => void

export const KeepPlaceContext = createContext<KeepPlace>((block, change) =>
  keepPlace(scrollerOf(block), false, block, change)
)
