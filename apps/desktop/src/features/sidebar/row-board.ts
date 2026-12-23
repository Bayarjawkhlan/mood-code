import { ROW_LINES, hiddenItems, hideSlot, moveSlot, showItem } from './row-layout'
import type { RowLayout, RowLine, RowSlot } from './row-layout'

// The three lines and the Hidden tray, as the arrow keys and the pointer go through them.
export const BOARD_ROWS = [...ROW_LINES, 'hidden'] as const

export type BoardRow = (typeof BOARD_ROWS)[number]

export type BoardSpot = { row: BoardRow; index: number }

export type BoardStep = 'left' | 'right' | 'up' | 'down'

export const isLine = (row: BoardRow): row is RowLine => row !== 'hidden'

export const slotsOf = (layout: RowLayout, row: BoardRow): ReadonlyArray<RowSlot> =>
  isLine(row) ? layout[row] : hiddenItems(layout)

export const slotOf = (layout: RowLayout, { row, index }: BoardSpot) => slotsOf(layout, row)[index]

const clampIndex = (index: number, count: number) => Math.max(0, Math.min(index, count - 1))

export const focusStep = (layout: RowLayout, { row, index }: BoardSpot, step: BoardStep): BoardSpot => {
  if (step === 'left' || step === 'right') {
    return { row, index: clampIndex(index + (step === 'left' ? -1 : 1), slotsOf(layout, row).length) }
  }
  const by = step === 'up' ? -1 : 1
  for (let at = BOARD_ROWS.indexOf(row) + by; at >= 0 && at < BOARD_ROWS.length; at += by) {
    const next = BOARD_ROWS[at]
    const count = next ? slotsOf(layout, next).length : 0
    if (next && count > 0) return { row: next, index: clampIndex(index, count) }
  }
  return { row, index }
}

export type BoardMove = { layout: RowLayout; spot: BoardSpot }

// Null when the item cannot go there: the title stays on a line, and a space hidden is a space gone.
export const moveTo = (layout: RowLayout, from: BoardSpot, to: BoardSpot): BoardMove | null => {
  const slot = slotOf(layout, from)
  if (slot === undefined) return null
  if (!isLine(to.row)) {
    if (slot === 'title' || slot === 'space' || !isLine(from.row)) return null
    const next = hideSlot(layout, { line: from.row, index: from.index })
    return { layout: next, spot: { row: 'hidden', index: hiddenItems(next).indexOf(slot) } }
  }
  const next =
    isLine(from.row) || slot === 'space'
      ? moveSlot(layout, { line: from.row as RowLine, index: from.index }, { line: to.row, index: to.index })
      : showItem(layout, slot, { line: to.row, index: to.index })
  const others = next[to.row].length - 1
  return { layout: next, spot: { row: to.row, index: Math.max(0, Math.min(to.index, others)) } }
}

export const carryStep = (layout: RowLayout, from: BoardSpot, step: BoardStep): BoardMove | null => {
  if (step === 'left' || step === 'right') {
    if (!isLine(from.row)) return null
    const index = from.index + (step === 'left' ? -1 : 1)
    return index < 0 || index >= layout[from.row].length ? null : moveTo(layout, from, { row: from.row, index })
  }
  const row = BOARD_ROWS[BOARD_ROWS.indexOf(from.row) + (step === 'up' ? -1 : 1)]
  if (row === undefined) return null
  // Out of the tray an item goes to the end of the line, where it disturbs the others least.
  const index = isLine(from.row) ? from.index : slotsOf(layout, row).length
  return moveTo(layout, from, { row, index: Math.min(index, slotsOf(layout, row).length) })
}

type Box = { left: number; right: number; top: number; bottom: number }

// Where in a line a dragged item lands, counted without it. Lines wrap, so the row of chips under the pointer decides.
export const dropIndex = (boxes: ReadonlyArray<Box>, x: number, y: number) => {
  const at = boxes.findIndex((box) => y < box.top || (y <= box.bottom && x < (box.left + box.right) / 2))
  return at === -1 ? boxes.length : at
}
