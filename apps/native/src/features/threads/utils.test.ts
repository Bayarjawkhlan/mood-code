import { setupI18n } from '@lingui/core'
import type { ProjectView, ThreadSummary } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import {
  environmentNames,
  groupByProject,
  liveEnvironmentFilter,
  projectRunsOn,
  rowAllows,
  runningSubagents,
  splitThreads,
  subagentsRunningLabel
} from './utils'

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
  it('leaves schedule runs out, settled or not', () => {
    const runs = {
      a: thread('a'),
      run: { ...thread('run'), scheduleId: 's1' },
      settledRun: { ...thread('settledRun'), scheduleId: 's1', settledAt: 5 }
    }
    const { active, settled } = splitThreads(runs, { projectId: null, environment: null, query: '' })
    expect(active.map((item) => item.id)).toEqual(['a'])
    expect(settled).toEqual([])
  })
})

describe('splitThreads sorting', () => {
  const threads = {
    b: { ...thread('Beta'), id: 'b', lastActivityAt: 3 },
    a: { ...thread('alpha'), id: 'a', lastActivityAt: 1 },
    p: { ...thread('Zulu'), id: 'p', lastActivityAt: 0, pinned: true }
  }
  const order = (sorting: 'activity' | 'title') =>
    splitThreads(threads, { projectId: null, environment: null, query: '' }, sorting).active.map((item) => item.id)

  it('keeps pinned threads first in both orders', () => {
    expect(order('activity')).toEqual(['p', 'b', 'a'])
    expect(order('title')).toEqual(['p', 'a', 'b'])
  })
})

describe('groupByProject', () => {
  it('groups in the order each project first appears', () => {
    const list = [
      { ...thread('1'), projectId: 'x' },
      { ...thread('2'), projectId: null },
      { ...thread('3'), projectId: 'x' }
    ]
    expect(groupByProject(list).map((group) => [group.projectId, group.threads.map((item) => item.id)])).toEqual([
      ['x', ['1', '3']],
      [null, ['2']]
    ])
  })
})

describe('threads that run on an environment', () => {
  const computed = { ...thread('c'), projectId: 'p1', runsOn: { environmentId: 'env-1', name: 'Linux box' } }
  const threads = { a: thread('a'), c: computed }

  it('filter by where they run and add that environment to the filter', () => {
    const ids = splitThreads(threads, { projectId: null, environment: { environment: 'Linux box' }, query: '' })
    expect(ids.active.map((item) => item.id)).toEqual(['c'])
    expect(environmentNames([project('p1')], Object.values(threads))).toEqual([null, 'Linux box'])
    expect(projectRunsOn(project('p1'), 'Linux box', Object.values(threads))).toBe(true)
    expect(projectRunsOn(project('p2'), 'Linux box', Object.values(threads))).toBe(false)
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

describe('runningSubagents', () => {
  it('shows the turn counts only while one still runs', () => {
    expect(runningSubagents({ ...thread('a'), turnSubThreads: { running: 1, started: 4 } })).toEqual({
      running: 1,
      started: 4
    })
    expect(runningSubagents({ ...thread('a'), turnSubThreads: { running: 0, started: 4 } })).toBeNull()
  })

  it('shows nothing for a desktop that sends no counts', () => {
    expect(runningSubagents({ ...thread('a'), subThreadsRunning: 2 })).toBeNull()
    expect(runningSubagents(undefined)).toBeNull()
  })
})

describe('subagentsRunningLabel', () => {
  const i18n = setupI18n({ locale: 'en', messages: { en: {} } })
  const t = i18n._.bind(i18n)
  it('reads both counts with the started count picking the plural', () => {
    expect(subagentsRunningLabel(t, { running: 1, started: 4 })).toBe('1 of 4 subagents running')
    expect(subagentsRunningLabel(t, { running: 1, started: 1 })).toBe('1 of 1 subagent running')
  })
})

describe('threads of a bot', () => {
  const home: ThreadSummary = { ...thread('home'), bot: { role: 'chat', botId: 'moss', isHome: true } }
  const side: ThreadSummary = { ...thread('side'), bot: { role: 'chat', botId: 'moss', isHome: false } }
  const look: ThreadSummary = { ...thread('look'), bot: { role: 'look', botId: 'moss' } }
  const worker: ThreadSummary = {
    ...thread('worker'),
    bot: { role: 'worker', botId: 'moss', source: 'chat', requester: null }
  }

  it('leaves chats and looks out of the thread list and keeps workers', () => {
    const { active } = splitThreads({ home, side, look, worker }, { projectId: null, environment: null, query: '' })
    expect(active.map((item) => item.id)).toEqual(['worker'])
  })

  it('offers only what the desktop accepts', () => {
    expect(rowAllows(home)).toEqual({ settle: false, snooze: false })
    expect(rowAllows(side)).toEqual({ settle: true, snooze: false })
    expect(rowAllows(look)).toEqual({ settle: false, snooze: false })
    expect(rowAllows(worker)).toEqual({ settle: true, snooze: true })
  })
})
