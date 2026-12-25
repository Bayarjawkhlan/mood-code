import { describe, expect, it } from 'vitest'

import { DEFAULT_ROW_SETTINGS, knownRowSettings } from '@/connection/row-settings'

import { chooseSwipe, rowSwipes } from './swipes'

const ANY = { settle: true, snooze: true, pin: true, settled: false }

describe('knownRowSettings', () => {
  it('starts with the row and the swipes as they always were', () => {
    expect(knownRowSettings({})).toEqual(DEFAULT_ROW_SETTINGS)
  })

  it('drops what this app does not know and keeps the rest', () => {
    const saved = { rowParts: ['agent', 'cost', 'project'], titleLines: 3, swipeFirst: 'archive', swipeFull: 'none' }
    expect(knownRowSettings(saved)).toEqual({
      rowParts: ['project', 'agent'],
      titleLines: 2,
      swipeFirst: 'settle',
      swipeSecond: 'snooze',
      swipeFull: 'none'
    })
    expect(knownRowSettings({ rowParts: [] }).rowParts).toEqual([])
    expect(knownRowSettings({ rowParts: 'all' }).rowParts).toEqual(DEFAULT_ROW_SETTINGS.rowParts)
  })

  it('never gives both buttons the same action', () => {
    expect(knownRowSettings({ swipeFirst: 'snooze' })).toMatchObject({ swipeFirst: 'snooze', swipeSecond: 'settle' })
  })
})

describe('rowSwipes', () => {
  it('settles and snoozes in the list, and marks as read in the Inbox', () => {
    expect(rowSwipes(DEFAULT_ROW_SETTINGS, ANY, 'list')).toEqual({ buttons: ['settle', 'snooze'], full: 'settle' })
    expect(rowSwipes(DEFAULT_ROW_SETTINGS, ANY, 'inbox')).toEqual({ buttons: ['read', 'snooze'], full: 'read' })
  })

  it('leaves out what a thread does not allow', () => {
    const settings = { swipeFirst: 'pin', swipeSecond: 'read', swipeFull: 'pin' } as const
    expect(rowSwipes(settings, { ...ANY, pin: false }, 'list')).toEqual({ buttons: ['read'], full: 'read' })
    expect(rowSwipes(DEFAULT_ROW_SETTINGS, { ...ANY, settle: false, snooze: false }, 'list')).toEqual({
      buttons: ['read'],
      full: 'read'
    })
  })

  it('only restores a settled thread', () => {
    const settings = { ...DEFAULT_ROW_SETTINGS, swipeFull: 'none' } as const
    expect(rowSwipes(settings, { ...ANY, settled: true }, 'list')).toEqual({ buttons: ['settle'], full: 'settle' })
  })

  it('can do without a full swipe', () => {
    expect(rowSwipes({ ...DEFAULT_ROW_SETTINGS, swipeFull: 'none' }, ANY, 'list').full).toBeNull()
  })
})

describe('chooseSwipe', () => {
  it('changes one button, or both when the other has that action', () => {
    expect(chooseSwipe(DEFAULT_ROW_SETTINGS, 'swipeSecond', 'pin')).toEqual({ swipeSecond: 'pin' })
    expect(chooseSwipe(DEFAULT_ROW_SETTINGS, 'swipeFirst', 'snooze')).toEqual({
      swipeFirst: 'snooze',
      swipeSecond: 'settle'
    })
  })
})
