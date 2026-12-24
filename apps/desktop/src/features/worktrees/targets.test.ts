import { describe, expect, it } from 'vitest'
import type { Thread } from '@/features/workspace/types'
import {
  existingWorktrees,
  hiddenBranches,
  idleTargets,
  isSettledTarget,
  runningSharer,
  settledTargets,
  unusedTargets
} from './targets'

const thread = (root: string | null, path: string | null, turnStartedAt: number | null) =>
  ({ worktree: { base: 'main', branch: 'b', root, path }, turnStartedAt }) as unknown as Thread

describe('idleTargets', () => {
  it('keeps out a worktree a thread started a turn on', () => {
    const threads = [thread('/w/a', '/w/a/app', 1), thread(null, '/w/b', null), thread('/w/c', null, null)]
    expect(idleTargets(threads, ['/w/a', '/w/b', '/w/c'])).toEqual(['/w/b', '/w/c'])
  })

  it('counts a worktree as running when any thread sharing it is', () => {
    const threads = [thread('/w/a', null, null), thread('/w/a', null, 5)]
    expect(idleTargets(threads, ['/w/a'])).toEqual([])
  })

  it('counts a sub-thread that shares the worktree through its folder', () => {
    const guest = { cwd: '/w/a/app', turnStartedAt: 5 } as unknown as Thread
    expect(idleTargets([thread('/w/a', '/w/a/app', null), guest], ['/w/a', '/w/ab'])).toEqual(['/w/ab'])
  })
})

const settledThread = (id: string, root: string | null, extra: Partial<Thread> = {}) =>
  ({
    id,
    projectId: 'p',
    updatedAt: 0,
    lastTurnEndedAt: null,
    turnStartedAt: null,
    settledAt: 1,
    archivedAt: null,
    ...(root !== null && { worktree: { base: 'main', branch: id, root, path: root } }),
    ...extra
  }) as unknown as Thread

describe('settledTargets', () => {
  const settled = (threads: Array<Thread>) => [...settledTargets(threads).keys()]

  it('needs every thread on the worktree settled', () => {
    const [a, b] = [settledThread('a', '/w'), settledThread('b', '/w')]
    expect(settled([a, { ...b, settledAt: null }])).toEqual([])
    expect(settled([a, b])).toEqual(['/w'])
    expect(settled([a, { ...b, settledAt: null, archivedAt: 2 }])).toEqual(['/w'])
  })

  it('waits for a settled thread that still runs, and for a sub-thread in the same folder', () => {
    const a = settledThread('a', '/w')
    expect(settled([a, settledThread('b', '/w', { turnStartedAt: 3 })])).toEqual([])
    expect(settled([a, settledThread('sub', null, { cwd: '/w/app', settledAt: null })])).toEqual([])
    expect(settled([a, settledThread('sub', null, { cwd: '/w/app' })])).toEqual(['/w'])
  })

  it('skips worktrees with only archived threads, not made yet, or on another computer', () => {
    expect(settled([settledThread('a', '/w', { settledAt: null, archivedAt: 1 })])).toEqual([])
    const pending = { worktree: { base: 'main', branch: 'b', root: null, path: null } }
    expect(settled([settledThread('b', null, pending)])).toEqual([])
    expect(settled([settledThread('c', '/w', { environmentId: 'env' })])).toEqual([])
  })

  it('answers for one worktree, archived threads included', () => {
    const archived = settledThread('a', '/w', { settledAt: null, archivedAt: 1 })
    expect(isSettledTarget([archived], '/w')).toBe(true)
    expect(isSettledTarget([archived], '/other')).toBe(false)
  })
})

describe('runningSharer', () => {
  const mine = settledThread('mine', '/w')

  it('finds another running thread in the same worktree', () => {
    const other = settledThread('other', '/w', { turnStartedAt: 1 })
    expect(runningSharer([mine, other], mine, '/w')?.id).toBe('other')
    expect(runningSharer([mine, { ...other, turnStartedAt: null }], mine, '/w')).toBeNull()
    expect(runningSharer([{ ...mine, turnStartedAt: 1 }], mine, '/w')).toBeNull()
  })

  it('works from a sub-thread that shares the folder, and ignores the project folder', () => {
    const sub = settledThread('sub', null, { cwd: '/w' })
    const parent = settledThread('parent', '/w', { turnStartedAt: 1 })
    expect(runningSharer([parent, sub], sub, '/w')?.id).toBe('parent')
    const home = settledThread('home', null)
    expect(runningSharer([parent, home], home, '/p/app')).toBeNull()
  })
})

describe('existingWorktrees', () => {
  it('lists each checkout of the project once, the most recent first', () => {
    const threads = [
      settledThread('old', '/w/a', { updatedAt: 1 }),
      settledThread('fork', '/w/a', { updatedAt: 0 }),
      settledThread('new', '/w/b', { updatedAt: 5 }),
      settledThread('elsewhere', '/w/c', { projectId: 'q' as Thread['projectId'] }),
      settledThread('home', null)
    ]
    expect(existingWorktrees(threads, 'p').map((worktree) => worktree.path)).toEqual(['/w/b', '/w/a'])
  })

  it('leaves out one that nothing was done in', () => {
    const worktree = { base: 'main', branch: 'mood/a', path: '/w/a', root: '/w/a', start: 'c', unused: true as const }
    const threads = [settledThread('a', '/w/a', { worktree }), settledThread('b', '/w/b')]
    expect(existingWorktrees(threads, 'p').map(({ path }) => path)).toEqual(['/w/b'])
    expect(unusedTargets(threads)).toEqual(['/w/a'])
    expect([...hiddenBranches(threads)]).toEqual(['mood/a'])
  })
})
