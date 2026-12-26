import { describe, expect, it } from 'vitest'

import { screenActions } from './answers'

describe('screenActions', () => {
  it('puts the desktop’s suggestion first and keeps three', () => {
    expect(
      screenActions({
        main: { action: 'merge', label: 'Merge…' },
        actions: ['askChanges', 'throwAway', 'merge', 'finish', 'checkAgain', 'delete']
      })
    ).toEqual(['merge', 'askChanges', 'finish'])
  })

  it('leaves the plan and the check to their own cards', () => {
    expect(
      screenActions({
        main: { action: 'answerPlan', label: 'Read the plan' },
        actions: ['answerPlan', 'pause', 'stop']
      })
    ).toEqual(['pause', 'stop'])
    expect(
      screenActions({ main: { action: 'allowCheck', label: 'Run the check' }, actions: ['allowCheck', 'takeAsIs'] })
    ).toEqual(['takeAsIs'])
  })

  it('offers only what the card lists', () => {
    expect(screenActions({ main: { action: 'start', label: 'Resume' }, actions: ['cancelMerge'] })).toEqual([
      'cancelMerge'
    ])
    expect(screenActions({ main: null, actions: ['ship', 'close', 'delete'] })).toEqual([])
  })
})
