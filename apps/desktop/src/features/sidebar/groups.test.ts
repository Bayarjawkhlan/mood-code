import { describe, expect, it } from 'vitest'
import { NO_PROJECT } from '@/features/workspace/constants'
import type { MadeWorktree, Project, ProjectChoice, ProjectId, Thread } from '@/features/workspace/types'
import { createListReuse, createReuse, projectTiles, railLists, sameGroup, samePinned, settledThreads } from './groups'
import type { PinnedEntry } from './groups'
import { DEFAULT_RAIL_ORDER } from './order'
import { NO_PIN_ORDER } from './pins'
import type { WorktreePin } from './pins'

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

const made = (path: string): MadeWorktree => ({ base: 'main', branch: `mood${path}`, path, root: path })

const childOf = (id: string, parentId: string, extra: Partial<Thread> = {}) =>
  thread(id, 'alpha', { parent: { threadId: parentId } as Thread['parent'], ...extra })

type Shown = { filter?: string; search?: string; worktrees?: Array<WorktreePin>; now?: number }

const listsOf = (threads: Array<Thread>, projects: Array<Project>, shown: Shown = {}) =>
  railLists(
    threads,
    projects,
    (shown.filter ?? null) as ProjectChoice | null,
    shown.search ?? '',
    shown.now ?? 0,
    DEFAULT_RAIL_ORDER,
    { worktrees: shown.worktrees ?? [], order: NO_PIN_ORDER }
  )

const ids = (threads: ReadonlyArray<Thread>) => threads.map((item) => item.id)

const keys = (...args: Parameters<typeof listsOf>) => listsOf(...args).groups.map((group) => group.key)

// `a >b` is a pinned thread with its sub-thread, `[/w a]` a pinned worktree.
const shapeOf = (entry: PinnedEntry) => {
  const rows = entry.kind === 'thread' ? entry.rows : entry.node.rows
  const text = rows.map((row) => `${'>'.repeat(row.depth)}${row.thread.id}`).join(' ')
  return entry.kind === 'thread' ? text : `[${entry.node.worktree?.path ?? 'home'}${text && ` ${text}`}]`
}

const projects = [project('alpha'), project('beta', { hiddenAt: 5 }), project('gamma', { archived: true })]

describe('railLists groups', () => {
  it('puts a thread that answers a question under the one that asked', () => {
    const asking = thread('q', 'alpha')
    const answers = { asks: { projectId: 'beta' as ProjectId }, parent: { threadId: 'q' } as Thread['parent'] }
    const [alpha] = listsOf([asking, thread('a', null, answers)], projects).groups
    expect(alpha?.active.map(({ id }) => id).toSorted()).toEqual(['a', 'q'])
    expect(keys([thread('a', null, answers)], projects)).toContain(NO_PROJECT)
  })

  it('leaves hidden and archived projects out of the list', () => {
    expect(keys([thread('t', 'beta')], projects)).toEqual(['alpha'])
  })

  it('finds a hidden project by its name or by a thread', () => {
    const threads = [thread('Fix login', 'beta'), thread('Other', 'beta'), thread('Other', 'alpha')]
    const byName = listsOf(threads, projects, { search: ' BET ' }).groups
    expect(byName.map((group) => group.key)).toEqual(['beta'])
    expect(byName[0]?.active).toHaveLength(2)
    const byThread = listsOf(threads, projects, { search: 'login' }).groups
    expect(byThread.map((group) => group.key)).toEqual(['beta'])
    expect(ids(byThread[0]?.active ?? [])).toEqual(['Fix login'])
    expect(keys(threads, projects, { search: 'nothing' })).toEqual([])
  })

  it('shows a hidden project the filter picked', () => {
    expect(keys([], projects, { filter: 'beta' })).toEqual(['beta'])
  })

  it('puts pinned projects first, sorts by activity and leaves out what has a list of its own', () => {
    const threads = [
      thread('old', 'beta', { updatedAt: 1 }),
      thread('new', 'beta', { updatedAt: 9 }),
      thread('pinned', 'beta', { updatedAt: 0, pinnedAt: 3 }),
      thread('done', 'beta', { settledAt: 2 }),
      thread('later', 'beta', { snoozedUntil: 99 }),
      thread('run', 'beta', { schedule: { scheduleId: 's', role: 'run' } }),
      thread('scratch', null)
    ]
    const { groups, pinned } = listsOf(threads, [project('alpha'), project('beta', { pinned: true })], { now: 10 })
    expect(groups.map((group) => group.key)).toEqual(['beta', 'alpha', NO_PROJECT])
    expect(ids(groups[0]?.active ?? [])).toEqual(['new', 'old'])
    expect(ids(groups[0]?.snoozed ?? [])).toEqual(['later'])
    expect(pinned.map(shapeOf)).toEqual(['pinned'])
  })

  it('keeps the header of a project with nothing left to list, but not No project', () => {
    const threads = [thread('a', 'alpha', { pinnedAt: 1 }), thread('b', 'alpha', { settledAt: 1 })]
    expect(keys([...threads, thread('c', null, { settledAt: 1 })], projects)).toEqual(['alpha'])
  })
})

describe('railLists pinned', () => {
  const home: WorktreePin = { projectId: 'alpha', worktree: null, pinnedAt: 5 }
  const tree: WorktreePin = { projectId: 'alpha', worktree: made('/w'), pinnedAt: 4 }
  const shown = (threads: Array<Thread>, extra: Shown = {}) => {
    const { groups, pinned } = listsOf(threads, projects, extra)
    return { pinned: pinned.map(shapeOf), rest: ids(groups.flatMap((group) => group.active)) }
  }

  it('takes the sub-threads of a pinned thread along, also a pinned one', () => {
    const threads = [thread('a', 'alpha', { pinnedAt: 1 }), childOf('b', 'a', { pinnedAt: 2 }), childOf('c', 'b')]
    expect(shown([...threads, thread('d', 'alpha')])).toEqual({ pinned: ['a >b >>c'], rest: ['d'] })
  })

  it('lists a pinned sub-thread by itself while its parent is not pinned', () => {
    const threads = [thread('a', 'alpha'), childOf('b', 'a', { pinnedAt: 2 }), childOf('c', 'b'), childOf('d', 'a')]
    expect(shown(threads)).toEqual({ pinned: ['b >c'], rest: ['a', 'd'] })
  })

  it('shows every open thread of a pinned worktree there only, pinned ones first', () => {
    const threads = [
      thread('a', 'alpha', { worktree: made('/w') }),
      thread('b', 'alpha', { worktree: made('/w'), pinnedAt: 9 }),
      childOf('c', 'a', { cwd: '/w' }),
      thread('done', 'alpha', { worktree: made('/w'), settledAt: 1 }),
      thread('later', 'alpha', { worktree: made('/w'), snoozedUntil: 99 }),
      thread('other', 'alpha', { worktree: made('/x') })
    ]
    expect(shown(threads, { worktrees: [tree] })).toEqual({ pinned: ['[/w b a >c]'], rest: ['other'] })
  })

  it('pins the project folder without the threads that work elsewhere', () => {
    const removedWorktree = { base: 'main', branch: 'gone' }
    const threads = [
      thread('a', 'alpha'),
      thread('b', 'alpha', { worktree: made('/w') }),
      thread('c', 'alpha', { runsOn: 'env' }),
      thread('d', 'alpha', { removedWorktree })
    ]
    expect(shown(threads, { worktrees: [home] })).toEqual({ pinned: ['[home a]'], rest: ['b', 'c', 'd'] })
  })

  it('brings a sub-thread to its own pinned worktree', () => {
    const threads = [thread('a', 'alpha', { pinnedAt: 1 }), childOf('b', 'a', { worktree: made('/w') })]
    expect(shown(threads, { worktrees: [tree] })).toEqual({ pinned: ['[/w b]', 'a'], rest: [] })
  })

  it('keeps a pinned worktree without an open thread, and drops one of a project that is gone', () => {
    const gone = { ...tree, projectId: 'zeta' }
    expect(shown([], { worktrees: [tree, gone] }).pinned).toEqual(['[/w]'])
  })

  it('follows hidden projects, the filter and the search', () => {
    const threads = [
      thread('login', 'alpha', { pinnedAt: 1 }),
      childOf('logout', 'login'),
      thread('hidden', 'beta', { pinnedAt: 2 }),
      thread('scratch', null, { pinnedAt: 3 }),
      thread('inside', 'alpha', { worktree: made('/w') })
    ]
    const pinned = (extra: Shown) => shown(threads, { worktrees: [tree], ...extra }).pinned
    expect(pinned({})).toEqual(['[/w inside]', 'scratch', 'login >logout'])
    expect(pinned({ filter: NO_PROJECT })).toEqual(['scratch'])
    expect(pinned({ filter: 'beta' })).toEqual(['hidden'])
    expect(pinned({ search: 'logout' })).toEqual(['login >logout'])
    expect(pinned({ search: 'login' })).toEqual(['login'])
    expect(pinned({ search: 'mood/w' })).toEqual(['[/w inside]'])
    expect(pinned({ search: 'insid' })).toEqual(['[/w inside]'])
    expect(pinned({ search: 'alph' })).toEqual(['[/w inside]', 'login >logout'])
  })
})

describe('settledThreads', () => {
  const threads = [
    thread('old', 'alpha', { settledAt: 1 }),
    thread('new', null, { settledAt: 9 }),
    thread('hidden', 'beta', { settledAt: 5 }),
    thread('open', 'alpha'),
    thread('archived', 'alpha', { settledAt: 7, archivedAt: 8 }),
    thread('run', 'alpha', { settledAt: 7, schedule: { scheduleId: 's', role: 'run' } })
  ]

  it('lists those of every project that shows, the newest settled first', () => {
    expect(ids(settledThreads(threads, projects, null, ''))).toEqual(['new', 'old'])
  })

  it('follows the filter and the search', () => {
    expect(ids(settledThreads(threads, projects, 'alpha' as ProjectId, ''))).toEqual(['old'])
    expect(ids(settledThreads(threads, projects, NO_PROJECT, ''))).toEqual(['new'])
    expect(ids(settledThreads(threads, projects, null, 'OL'))).toEqual(['old'])
    expect(ids(settledThreads(threads, projects, null, 'alpha'))).toEqual(['old'])
    expect(ids(settledThreads(threads, projects, null, 'hidd'))).toEqual(['hidden'])
  })
})

describe('projectTiles', () => {
  it('opens a pinned thread before the others, as the list did', () => {
    const threads = [thread('new', 'alpha', { updatedAt: 9 }), thread('pinned', 'alpha', { pinnedAt: 1 })]
    const tiles = projectTiles(threads, [...projects, project('delta')], 0, DEFAULT_RAIL_ORDER)
    expect(tiles.map((tile) => [tile.project.id, tile.threadId])).toEqual([
      ['alpha', 'pinned'],
      ['delta', null]
    ])
  })
})

describe('reuse', () => {
  const [a, b] = [thread('a', 'alpha', { pinnedAt: 1 }), thread('b', 'delta')]
  const all = [project('alpha'), project('delta')]

  it('hands back the groups and pins whose threads did not change', () => {
    const [groups, pins] = [createReuse(sameGroup), createReuse(samePinned)]
    const lists = (threads: Array<Thread>) => {
      const next = listsOf(threads, all)
      return { groups: groups(next.groups), pinned: pins(next.pinned) }
    }
    const first = lists([a, b])
    const second = lists([a, { ...b, unread: true }])
    expect(second.groups[0]).toBe(first.groups[0])
    expect(second.groups[1]).not.toBe(first.groups[1])
    expect(second.pinned[0]).toBe(first.pinned[0])
    expect(lists([{ ...a, unread: true }, b]).pinned[0]).not.toBe(first.pinned[0])
  })

  it('hands back a list with the same threads', () => {
    const reuse = createListReuse()
    const first = reuse([a, b])
    expect(reuse([a, b])).toBe(first)
    expect(reuse([a])).toEqual([a])
  })
})
