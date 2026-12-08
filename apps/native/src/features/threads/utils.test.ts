import type { ProjectView, ThreadSummary } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { environmentNames, liveEnvironmentFilter, splitThreads } from './utils'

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

const thread = (id: string, environmentName?: string): ThreadSummary => ({
  id,
  projectId: null,
  title: id,
  agent: 'claude',
  status: 'idle',
  turnStartedAt: null,
  lastActivityAt: 0,
  unread: false,
  pinned: false,
  snoozedUntil: null,
  settledAt: null,
  pendingApprovals: 0,
  queued: 0,
  subThreadsRunning: 0,
  limit: null,
  preview: '',
  ...(environmentName && { environmentName })
})

describe('splitThreads', () => {
  const threads = { a: thread('a'), b: thread('b', 'Studio') }
  const ids = (environment: { environment: string | null } | null) =>
    splitThreads(threads, { projectId: null, environment, query: '' }).active.map((item) => item.id)

  it('keeps the desktop and each environment apart', () => {
    expect(ids(null).toSorted()).toEqual(['a', 'b'])
    expect(ids({ environment: null })).toEqual(['a'])
    expect(ids({ environment: 'Studio' })).toEqual(['b'])
  })
})

describe('liveEnvironmentFilter', () => {
  it('keeps a saved environment the desktop still reaches', () => {
    expect(liveEnvironmentFilter({ environment: 'Studio' }, [null, 'Studio'])).toEqual({ environment: 'Studio' })
    expect(liveEnvironmentFilter({ environment: null }, [null])).toEqual({ environment: null })
  })

  it('falls back to every environment when the saved one is gone', () => {
    expect(liveEnvironmentFilter({ environment: 'Pi' }, [null, 'Studio'])).toBeNull()
    expect(liveEnvironmentFilter(null, [null, 'Studio'])).toBeNull()
  })
})
