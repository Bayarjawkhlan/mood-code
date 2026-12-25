import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'

import { NEEDS_PUSH, searchSettings } from './search'
import type { ServerRow } from './server-rows'

const t = (descriptor: MessageDescriptor) => descriptor.message ?? ''
const none = { row: () => false, need: () => false }

const labels = (query: string, missing: Parameters<typeof searchSettings>[2] = none) =>
  searchSettings(t, query, missing).map((match) => match.label)

describe('searchSettings', () => {
  it('finds nothing for an empty search', () => {
    expect(labels('  ')).toEqual([])
  })

  it('finds a row on a sub-screen by part of its label and names the screen to open', () => {
    expect(searchSettings(t, 'text si', none)).toEqual([
      {
        id: 'Appearance/Text size',
        part: 'phone',
        href: '/settings/appearance',
        label: 'Text size',
        screen: 'Appearance'
      }
    ])
  })

  it('finds a desktop switch, and leaves it out when the desktop does not have it', () => {
    expect(labels('simulators')).toEqual(['Agents can use simulators'])
    const missing = { ...none, row: (row: ServerRow) => row.type === 'toggle' && row.key === 'agentsUseSimulators' }
    expect(labels('simulators', missing)).toEqual([])
  })

  it('finds every kind of agent setting, and no page the desktop has nothing for', () => {
    expect(labels('fallback')).toEqual(['Fallback chain'])
    expect(labels('squash')).toEqual([])
    expect(labels('merge pull requests')).toEqual(['Merge pull requests with'])
    expect(labels('reviewed')).toEqual(['Jobs are reviewed by'])
    expect(labels('levels')).toEqual(['Levels of sub-threads'])
    expect(labels('sub-threads', { ...none, row: () => true })).toEqual([])
  })

  it('names notifications while the app is closed only where they can work', () => {
    expect(labels('closed')).toContain('While the app is closed')
    expect(labels('closed', { ...none, need: (need) => need === NEEDS_PUSH })).toEqual([])
  })

  it('leaves out a screen the desktop has nothing for', () => {
    expect(labels('worktrees')).toContain('Worktrees')
    expect(labels('worktrees', { ...none, need: () => true })).not.toContain('Worktrees')
  })

  it('takes words in any order and ignores case', () => {
    expect(labels('DRAFT create')).toContain('Create as draft')
  })

  it('lists label matches before rows that match only through their screen', () => {
    const found = labels('keyboard')
    expect(found).toEqual(['Keyboard', 'Return key'])
  })
})
