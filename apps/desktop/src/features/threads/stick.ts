import { STICK_TO_BOTTOM_PX } from './constants'

type Place = Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>

// `restTop` is where the jump came to rest; null while it is on its way.
type Jump = { top: number; at: number; restTop: number | null }

// Browsers end a smooth scroll within this, and WebKit has no `scrollend` before Safari 26.2.
const JUMP_MS = 1500
const SLACK_PX = 4

// A jump from the end starts, and may land, close to it, and a streaming turn would take it back down from there. So
// after a jump only a scroll further down follows the end again.
export const afterScroll = (jump: Jump | null, place: Place, now: number): { jump: Jump | null; isStuck: boolean } => {
  const lowest = place.scrollHeight - place.clientHeight
  const isNearEnd = lowest - place.scrollTop < STICK_TO_BOTTOM_PX
  if (!jump) return { jump, isStuck: isNearEnd }
  if (jump.restTop === null) {
    if (Math.abs(place.scrollTop - Math.min(jump.top, lowest)) <= SLACK_PX)
      return { jump: { ...jump, restTop: place.scrollTop }, isStuck: false }
    if (now - jump.at < JUMP_MS) return { jump, isStuck: false }
  }
  if (!isNearEnd) return { jump: null, isStuck: false }
  const isBelow = place.scrollTop > (jump.restTop ?? jump.top) + SLACK_PX
  return isBelow ? { jump: null, isStuck: true } : { jump, isStuck: false }
}

const jumps = new WeakMap<HTMLElement, Jump>()

export const isInJump = (scroller: HTMLElement) => jumps.has(scroller)

export const endScrollJump = (scroller: HTMLElement) => void jumps.delete(scroller)

export const scrollToTop = (scroller: HTMLElement, top: number, behavior: ScrollBehavior) => {
  jumps.set(scroller, { top: Math.max(0, top), at: performance.now(), restTop: null })
  scroller.scrollTo({ top, behavior })
  const takeOver = () => {
    const jump = jumps.get(scroller)
    if (jump) jumps.set(scroller, { ...jump, restTop: jump.restTop ?? scroller.scrollTop })
  }
  scroller.addEventListener('wheel', takeOver, { passive: true, once: true })
  // A chat that just opened still grows above the target, so its first scroll ends off `top` and never counts as rest.
  if (behavior === 'instant') scroller.addEventListener('scroll', takeOver, { once: true })
}

export const isStuckAfterScroll = (scroller: HTMLElement) => {
  const { jump, isStuck } = afterScroll(jumps.get(scroller) ?? null, scroller, performance.now())
  if (jump) jumps.set(scroller, jump)
  else jumps.delete(scroller)
  return isStuck
}
