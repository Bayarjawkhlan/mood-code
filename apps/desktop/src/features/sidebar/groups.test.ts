import { describe, expect, it } from 'vitest'
import { NO_PROJECT } from '@/features/workspace/constants'
import type { Project, ProjectId, Thread } from '@/features/workspace/types'
import { createGroupReuse, railGroups } from './groups'

const project = (id: string, extra: Partial<Project> = {}) =>
  ({ id: id as ProjectId, name: id, path: `/p/${id}`, pinned: false, ...extra }) as Project

const thread = (id: string, projectId: string | null, extra: Partial<Thread> = {}) =>
  ({
    id,
    projectId,
    title: id,
    updatedAt: 1,
    lastTurnEndedAt: null,
    turnStartedAt: null,
    settledAt: null,
    archivedAt: null,
    snoozedUntil: null,
    pinnedAt: null,
    ...extra
  }) as unknown as Thread

const keys = (groups: ReturnType<typeof railGroups>) => groups.map((group) => group.key)

describe('railGroups', () => {
  const projects = [project('alpha'), project('beta', { hiddenAt: 5 }), project('gamma', { archived: true })]

  it('puts a thread that answers a question under the one that asked', () => {
    const asking = thread('q', 'alpha')
    const answers = { asks: { projectId: 'beta' as ProjectId }, parent: { threadId: 'q' } as Thread['parent'] }
    const [alpha] = railGroups([asking, thread('a', null, answers)], projects, null, '', 0)
    expect(alpha?.active.map(({ id }) => id).toSorted()).toEqual(['a', 'q'])
    expect(keys(railGroups([thread('a', null, answers)], projects, null, '', 0))).toContain(NO_PROJECT)
  })

  it('leaves hidden and archived projects out of the list', () => {
    expect(keys(railGroups([thread('t', 'beta')], projects, null, '', 0))).toEqual(['alpha'])
  })

  it('finds a hidden project by its name or by a thread', () => {
    const threads = [thread('Fix login', 'beta'), thread('Other', 'beta'), thread('Other', 'alpha')]
    const byName = railGroups(threads, projects, null, ' BET ', 0)
    expect(keys(byName)).toEqual(['beta'])
    expect(byName[0]?.active).toHaveLength(2)
    const byThread = railGroups(threads, projects, null, 'login', 0)
    expect(keys(byThread)).toEqual(['beta'])
    expect(byThread[0]?.active.map((item) => item.id)).toEqual(['Fix login'])
    expect(railGroups(threads, projects, null, 'nothing', 0)).toEqual([])
  })

  it('shows a hidden project the filter picked', () => {
    expect(keys(railGroups([], projects, 'beta' as ProjectId, '', 0))).toEqual(['beta'])
  })

  it('puts pinned projects and threads first and sorts the rest by activity', () => {
    const threads = [
      thread('old', 'beta', { updatedAt: 1 }),
      thread('new', 'beta', { updatedAt: 9 }),
      thread('pinned', 'beta', { updatedAt: 0, pinnedAt: 3 }),
      thread('done', 'beta', { settledAt: 2 }),
      thread('later', 'beta', { snoozedUntil: 99 }),
      thread('run', 'beta', { schedule: { scheduleId: 's', role: 'run' } }),
      thread('scratch', null)
    ]
    const groups = railGroups(threads, [project('alpha'), project('beta', { pinned: true })], null, '', 10)
    expect(keys(groups)).toEqual(['beta', 'alpha', NO_PROJECT])
    expect(groups[0]?.active.map((item) => item.id)).toEqual(['pinned', 'new', 'old'])
    expect(groups[0]?.settled.map((item) => item.id)).toEqual(['done'])
    expect(groups[0]?.snoozed.map((item) => item.id)).toEqual(['later'])
  })
})

describe('createGroupReuse', () => {
  it('hands back the groups whose threads did not change', () => {
    const projects = [project('alpha'), project('beta')]
    const [a, b] = [thread('a', 'alpha'), thread('b', 'beta')]
    const reuse = createGroupReuse()
    const first = reuse(railGroups([a, b], projects, null, '', 0))
    const second = reuse(railGroups([a, { ...b, unread: true }], projects, null, '', 0))
    expect(second[0]).toBe(first[0])
    expect(second[1]).not.toBe(first[1])
  })
})
