import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'

import { searchSettings } from './search'

const t = (descriptor: MessageDescriptor) => descriptor.message ?? ''
const none = () => false

const labels = (query: string, missing = none as (toggle: string) => boolean) =>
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
    expect(labels('simulators', (toggle) => toggle === 'agentsUseSimulators')).toEqual([])
  })

  it('takes words in any order and ignores case', () => {
    expect(labels('DRAFT create')).toContain('Create as draft')
  })

  it('lists label matches before rows that match only through their screen', () => {
    const found = labels('keyboard')
    expect(found).toEqual(['Keyboard', 'Return key'])
  })
})
