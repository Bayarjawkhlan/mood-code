import { describe, expect, it } from 'vitest'
import type { ChatItem } from '@/features/workspace/types'
import {
  CARD_LINES,
  DEFAULT_CARD_LINES,
  DEFAULT_ROW_LAYOUT,
  ROW_ITEMS,
  ROW_PRESETS,
  addSpace,
  canAddSpace,
  changedLines,
  hiddenItems,
  hideSlot,
  moveCardLine,
  moveSlot,
  parseCardLines,
  parseRowLayout,
  planRow,
  presetOf,
  setForm,
  showItem
} from './row-layout'
import type { RowItem, RowLayout } from './row-layout'

const shown = (...items: Array<RowItem>) => new Set<RowItem>(['title', 'time', ...items])

describe('parseRowLayout', () => {
  it('gives today’s rows to a state without a layout, and to one that is not a layout', () => {
    for (const raw of [undefined, null, 'two', [], {}, { top: 'title' }, { top: [1, null], middle: {} }]) {
      expect(parseRowLayout(raw)).toEqual(DEFAULT_ROW_LAYOUT)
    }
  })

  it('reads back every starting point unchanged', () => {
    for (const layout of Object.values(ROW_PRESETS)) {
      expect(parseRowLayout(JSON.parse(JSON.stringify(layout)))).toEqual(layout)
    }
  })

  it('drops doubles and unknown items, and leaves missing ones hidden', () => {
    const layout = parseRowLayout({
      top: ['time', 'title', 'time', 'weather'],
      middle: ['title', 'branch', 7],
      forms: { title: 'nine', branch: 'always' }
    })
    expect(layout).toMatchObject({ top: ['time', 'title'], middle: ['branch'], bottom: [], sameHeight: false })
    expect(layout.forms).toEqual({ title: 'one', branch: 'always', project: 'tile', agent: 'logo' })
    expect(hiddenItems(layout)).toEqual(['pin', 'pullRequest', 'subAgents', 'project', 'agent', 'computer', 'changes'])
  })

  it('puts a lost title back first and keeps at most six spaces', () => {
    const layout = parseRowLayout({ top: ['time'], bottom: Array.from({ length: 9 }, () => 'space') })
    expect(layout.top).toEqual(['title', 'time'])
    expect(layout.bottom).toHaveLength(6)
    expect(canAddSpace(layout)).toBe(false)
    expect(addSpace(layout, 'top')).toBe(layout)
  })
})

describe('moving items', () => {
  const layout: RowLayout = { ...DEFAULT_ROW_LAYOUT, top: ['title', 'space', 'time'], middle: ['branch', 'agent'] }

  it('moves within a line, counting the line without the item', () => {
    expect(moveSlot(layout, { line: 'top', index: 0 }, { line: 'top', index: 1 }).top).toEqual([
      'space',
      'title',
      'time'
    ])
    expect(moveSlot(layout, { line: 'top', index: 2 }, { line: 'top', index: 9 }).top).toEqual([
      'title',
      'space',
      'time'
    ])
  })

  it('moves between lines and out of the tray', () => {
    const moved = moveSlot(layout, { line: 'top', index: 2 }, { line: 'middle', index: 1 })
    expect([moved.top, moved.middle]).toEqual([
      ['title', 'space'],
      ['branch', 'time', 'agent']
    ])
    expect(showItem(layout, 'pin', { line: 'bottom', index: 0 }).bottom).toEqual(['pin'])
    expect(showItem(layout, 'time', { line: 'bottom', index: 0 })).toMatchObject({
      top: ['title', 'space'],
      bottom: ['time']
    })
  })

  it('hides anything but the title', () => {
    expect(hideSlot(layout, { line: 'top', index: 0 })).toBe(layout)
    expect(hideSlot(layout, { line: 'top', index: 1 }).top).toEqual(['title', 'time'])
    expect(hiddenItems(hideSlot(layout, { line: 'middle', index: 0 }))).toContain('branch')
  })

  it('knows which starting point a layout is, whatever its height switch says', () => {
    expect(presetOf(DEFAULT_ROW_LAYOUT)).toBe('one')
    expect(presetOf({ ...ROW_PRESETS.card, sameHeight: true })).toBe('card')
    expect(presetOf(setForm(DEFAULT_ROW_LAYOUT, 'title', 'two'))).toBeNull()
  })
})

describe('planRow', () => {
  it('keeps today’s row: marks beside the title and the branch, in the same order', () => {
    expect(planRow(DEFAULT_ROW_LAYOUT, shown())).toEqual({ lines: [['title']], beside: ['time'] })
    expect(planRow(DEFAULT_ROW_LAYOUT, shown('branch', 'pin', 'pullRequest', 'subAgents'))).toEqual({
      lines: [['title'], ['branch']],
      beside: ['pin', 'pullRequest', 'subAgents', 'time']
    })
  })

  it('folds a line with nothing but spaces to show', () => {
    const layout: RowLayout = { ...DEFAULT_ROW_LAYOUT, middle: ['space', 'pin', 'space'], bottom: ['branch'] }
    expect(planRow(layout, shown('branch')).lines).toEqual([['title'], ['branch']])
  })

  it('keeps empty lines for the same height, but not lines the user left empty', () => {
    const layout = { ...DEFAULT_ROW_LAYOUT, sameHeight: true }
    expect(planRow(layout, shown())).toEqual({ lines: [['title'], []], beside: ['time'] })
  })

  it('leaves the lines alone once one uses a space', () => {
    expect(planRow(ROW_PRESETS.two, shown('agent', 'branch'))).toEqual({
      lines: [
        ['title', 'time'],
        ['agent', 'branch', 'space']
      ],
      beside: []
    })
  })

  it('has every item in some place for every starting point', () => {
    for (const layout of Object.values(ROW_PRESETS)) {
      const plan = planRow(layout, new Set(ROW_ITEMS))
      const placed = [...plan.lines.flat(), ...plan.beside].filter((slot) => slot !== 'space')
      expect([...placed, ...hiddenItems(layout)].toSorted()).toEqual([...ROW_ITEMS].toSorted())
    }
  })
})

describe('changedLines', () => {
  it('adds up edits that worked', () => {
    const tool = (added: number, removed: number, isError = false) =>
      ({ id: 'x', kind: 'tool', added, removed, isError }) as unknown as ChatItem
    expect(changedLines([tool(3, 1), tool(2, 0), tool(9, 9, true)])).toEqual({ added: 5, removed: 1 })
    expect(changedLines([])).toBeNull()
  })
})

describe('hover card lines', () => {
  it('keeps the order and adds lines it does not know as hidden', () => {
    expect(parseCardLines(undefined)).toEqual(DEFAULT_CARD_LINES)
    const lines = parseCardLines([{ id: 'agent', shown: false }, { id: 'project' }, { id: 'agent' }, { id: 'x' }, 4])
    expect(lines.slice(0, 2)).toEqual([
      { id: 'agent', shown: false },
      { id: 'project', shown: true }
    ])
    expect(lines).toHaveLength(CARD_LINES.length)
    expect(lines.slice(2).every((line) => !line.shown)).toBe(true)
    expect(moveCardLine(lines, 'project', 0)[0]?.id).toBe('project')
  })
})
