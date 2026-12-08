import type { ProjectView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { environmentNames } from './utils'

const project = (id: string, environmentName?: string, archived = false): ProjectView => ({
  id,
  name: id,
  path: `/p/${id}`,
  shortName: id,
  color: 'blue',
  pinned: false,
  archived,
  ...(environmentName && { environmentName })
})

describe('environmentNames', () => {
  it('always has the desktop itself, then each other computer once', () => {
    expect(environmentNames([])).toEqual([null])
    expect(environmentNames([project('a'), project('b', 'Studio'), project('c', 'Studio')])).toEqual([null, 'Studio'])
  })

  it('skips computers whose only projects are archived', () => {
    expect(environmentNames([project('a', 'Pi', true)])).toEqual([null])
  })
})
