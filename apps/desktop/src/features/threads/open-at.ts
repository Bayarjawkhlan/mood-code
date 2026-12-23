import type { OpenThreadAt } from '@/features/settings/types'
import { promptElements } from './utils'

// No prompt is a place above the first one, counted from the top.
type Place = { promptId: string | null; offset: number }

const EDGE_PX = 12

// Where each thread was left, until the app quits; a thread left at its end has no entry.
const places = new Map<string, Place>()

const topOf = (scroller: HTMLElement, element: HTMLElement) =>
  element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop

export const rememberPlace = (threadId: string, scroller: HTMLElement, isAtEnd: boolean) => {
  places.delete(threadId)
  if (isAtEnd) return
  const above = [...promptElements(scroller)].findLast(([, element]) => topOf(scroller, element) <= scroller.scrollTop)
  places.set(
    threadId,
    above
      ? { promptId: above[0], offset: scroller.scrollTop - topOf(scroller, above[1]) }
      : { promptId: null, offset: scroller.scrollTop }
  )
}

// Null is the end.
export const openingTop = (threadId: string, scroller: HTMLElement, at: OpenThreadAt): number | null => {
  if (at === 'end') return null
  const prompts = promptElements(scroller)
  if (at === 'lastPrompt') {
    const last = [...prompts.values()].at(-1)
    return last ? Math.max(0, topOf(scroller, last) - EDGE_PX) : null
  }
  const place = places.get(threadId)
  if (place?.promptId === null) return place.offset
  const element = place && prompts.get(place.promptId)
  return element ? topOf(scroller, element) + place.offset : null
}
