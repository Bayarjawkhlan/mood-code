import { describe, expect, it } from 'vitest'
import { sectionRows, urgentRing } from './sections'

const rows = Array.from({ length: 10 }, (_, index) => index + 1)
const none = () => false
const OPEN = { isFolded: false, showsAll: false, isOpened: none, needsYou: none }

describe('sectionRows', () => {
  it('shows the first 6 rows and says how many are left', () => {
    expect(sectionRows(rows, OPEN)).toEqual({ shown: [1, 2, 3, 4, 5, 6], more: 4 })
    expect(sectionRows(rows.slice(0, 6), OPEN)).toEqual({ shown: [1, 2, 3, 4, 5, 6], more: 0 })
  })

  it('keeps a later row that is opened or needs the owner, in its place', () => {
    const rules = { ...OPEN, isOpened: (row: number) => row === 10, needsYou: (row: number) => row === 8 }
    expect(sectionRows(rows, rules)).toEqual({ shown: [1, 2, 3, 4, 5, 6, 8, 10], more: 2 })
  })

  it('shows everything once asked to', () => {
    expect(sectionRows(rows, { ...OPEN, showsAll: true })).toEqual({ shown: rows, more: 0 })
  })

  it('leaves only the opened rows when folded, also after all were shown', () => {
    const rules = { isFolded: true, showsAll: true, isOpened: (row: number) => row === 9, needsYou: () => true }
    expect(sectionRows(rows, rules)).toEqual({ shown: [9], more: 0 })
    expect(sectionRows(rows, { ...rules, isOpened: none })).toEqual({ shown: [], more: 0 })
  })
})

describe('urgentRing', () => {
  it('says somebody waits before it says somebody works, and nothing else', () => {
    expect(urgentRing(['idle', 'working', 'needsYou'])).toBe('needsYou')
    expect(urgentRing(['snoozed', 'working'])).toBe('working')
    expect(urgentRing(['idle', 'doneUnread', 'snoozed'])).toBeNull()
  })
})
