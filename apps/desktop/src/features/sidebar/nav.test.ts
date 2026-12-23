import { describe, expect, it } from 'vitest'
import { DEFAULT_SIDEBAR_ITEMS, moveItem, parseSidebarItems, pinnedItems, placeItem, unpinnedItems } from './nav'

describe('parseSidebarItems', () => {
  it('starts from the defaults', () => {
    expect(parseSidebarItems(undefined)).toEqual(DEFAULT_SIDEBAR_ITEMS)
    expect(pinnedItems(DEFAULT_SIDEBAR_ITEMS)).toEqual(['inbox', 'threads', 'jobs', 'findSessions', 'schedules'])
    expect(unpinnedItems(DEFAULT_SIDEBAR_ITEMS)).toEqual(['memory', 'skills', 'plugins', 'pullRequests'])
  })

  it('keeps the saved order and pins, drops unknown and repeated ids', () => {
    const items = parseSidebarItems([
      { id: 'memory', pinned: true },
      { id: 'gone', pinned: true },
      { id: 'inbox', pinned: false },
      { id: 'memory', pinned: false }
    ])
    expect(items[0]).toEqual({ id: 'memory', pinned: true })
    expect(items.find((item) => item.id === 'inbox')).toEqual({ id: 'inbox', pinned: false })
    expect(items).toHaveLength(DEFAULT_SIDEBAR_ITEMS.length)
  })

  it('puts a missing item after the saved item before it by default', () => {
    const items = parseSidebarItems([
      { id: 'plugins', pinned: false },
      { id: 'inbox', pinned: true }
    ])
    expect(items.map((item) => item.id).slice(0, 4)).toEqual(['plugins', 'pullRequests', 'inbox', 'threads'])
  })
})

describe('moving items', () => {
  it('stays in its group', () => {
    const items = moveItem(DEFAULT_SIDEBAR_ITEMS, 'schedules', -1)
    expect(pinnedItems(items)).toEqual(['inbox', 'threads', 'jobs', 'schedules', 'findSessions'])
    expect(moveItem(DEFAULT_SIDEBAR_ITEMS, 'inbox', -1)).toEqual(DEFAULT_SIDEBAR_ITEMS)
    expect(pinnedItems(moveItem(DEFAULT_SIDEBAR_ITEMS, 'schedules', 1))).toEqual([
      'inbox',
      'threads',
      'jobs',
      'findSessions',
      'schedules'
    ])
  })

  it('places an item before or after another', () => {
    expect(pinnedItems(placeItem(DEFAULT_SIDEBAR_ITEMS, 'inbox', 'schedules', 'after'))).toEqual([
      'threads',
      'jobs',
      'findSessions',
      'schedules',
      'inbox'
    ])
    expect(pinnedItems(placeItem(DEFAULT_SIDEBAR_ITEMS, 'schedules', 'inbox', 'before'))).toEqual([
      'schedules',
      'inbox',
      'threads',
      'jobs',
      'findSessions'
    ])
  })
})
