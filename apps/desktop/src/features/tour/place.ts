import type { Box } from './types'

type Size = { width: number; height: number }

const GAP = 14
const EDGE = 12

const clamp = (value: number, max: number) => Math.min(Math.max(EDGE, value), Math.max(EDGE, max))

// Beside the target where there is room, on the side that covers the least of it.
export const placeCard = (target: Box | null, card: Size, view: Size): { left: number; top: number } => {
  const maxLeft = view.width - card.width - EDGE
  const maxTop = view.height - card.height - EDGE
  const centre = { left: (view.width - card.width) / 2, top: (view.height - card.height) / 2 }
  if (target === null) return centre
  const right = target.left + target.width + GAP
  const below = target.top + target.height + GAP
  const left = target.left - card.width - GAP
  const above = target.top - card.height - GAP
  const isWide = target.width > target.height
  if (!isWide && right <= maxLeft) return { left: right, top: clamp(target.top, maxTop) }
  if (below <= maxTop) return { left: clamp(target.left, maxLeft), top: below }
  if (right <= maxLeft) return { left: right, top: clamp(target.top, maxTop) }
  if (left >= EDGE) return { left, top: clamp(target.top, maxTop) }
  if (above >= EDGE) return { left: clamp(target.left, maxLeft), top: above }
  return centre
}

// The part of a box that is inside the window, grown by a little so the outline does not touch what it shows.
export const shownBox = ({ left, top, width, height }: Box, view: Size, room = 4): Box => {
  const from = { left: Math.max(0, left - room), top: Math.max(0, top - room) }
  return {
    ...from,
    width: Math.min(view.width, left + width + room) - from.left,
    height: Math.min(view.height, top + height + room) - from.top
  }
}
