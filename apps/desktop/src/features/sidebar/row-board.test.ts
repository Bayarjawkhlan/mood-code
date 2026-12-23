import { describe, expect, it } from 'vitest'
import { carryStep, dropIndex, focusStep, moveTo } from './row-board'
import type { BoardSpot, BoardStep } from './row-board'
import { DEFAULT_ROW_LAYOUT, hiddenItems } from './row-layout'

const layout = { ...DEFAULT_ROW_LAYOUT, top: ['title', 'space', 'time'], bottom: [] } as const
const at = (row: BoardSpot['row'], index: number): BoardSpot => ({ row, index })

describe('focusStep', () => {
  it('stays in the line sideways and skips empty lines up and down', () => {
    expect(focusStep(layout, at('top', 2), 'right')).toEqual(at('top', 2))
    expect(focusStep(layout, at('top', 2), 'down')).toEqual(at('middle', 0))
    expect(focusStep(layout, at('middle', 0), 'down')).toEqual(at('hidden', 0))
    expect(focusStep(layout, at('hidden', 3), 'up')).toEqual(at('middle', 0))
    expect(focusStep(layout, at('top', 0), 'up')).toEqual(at('top', 0))
  })
})

describe('carryStep', () => {
  it('carries an item through every line into the tray and back', () => {
    const steps: Array<BoardStep> = ['down', 'down', 'down', 'up', 'up', 'up']
    let state = { layout: layout as typeof DEFAULT_ROW_LAYOUT, spot: at('top', 2) }
    const rows: Array<string> = []
    for (const step of steps) {
      const next = carryStep(state.layout, state.spot, step)
      if (!next) throw new Error(`stuck at ${step}`)
      state = next
      rows.push(state.spot.row)
      if (state.spot.row !== 'hidden') expect(state.layout[state.spot.row][state.spot.index]).toBe('time')
    }
    expect(rows).toEqual(['middle', 'bottom', 'hidden', 'bottom', 'middle', 'top'])
  })

  it('stops at the ends and keeps the title and spaces out of the tray', () => {
    expect(carryStep(layout, at('top', 0), 'left')).toBeNull()
    expect(carryStep(layout, at('top', 0), 'up')).toBeNull()
    expect(moveTo(layout, at('top', 0), at('hidden', 0))).toBeNull()
    expect(moveTo(layout, at('top', 1), at('hidden', 0))).toBeNull()
    expect(carryStep(layout, at('hidden', 0), 'right')).toBeNull()
  })

  it('hides an item where the tray lists it', () => {
    const hidden = moveTo(layout, at('top', 2), at('hidden', 0))
    expect(hidden?.spot).toEqual(at('hidden', hiddenItems(hidden?.layout ?? layout).indexOf('time')))
  })
})

describe('dropIndex', () => {
  const box = (left: number, top: number) => ({ left, right: left + 40, top, bottom: top + 20 })

  it('lands before the chip whose first half the pointer is on, row by row', () => {
    const boxes = [box(0, 0), box(50, 0), box(0, 30)]
    expect(dropIndex(boxes, 10, 10)).toBe(0)
    expect(dropIndex(boxes, 30, 10)).toBe(1)
    expect(dropIndex(boxes, 95, 10)).toBe(2)
    expect(dropIndex(boxes, 60, 40)).toBe(3)
    expect(dropIndex([], 5, 5)).toBe(0)
  })
})
