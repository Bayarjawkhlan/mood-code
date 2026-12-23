import '@/lib/page-stub'
import { i18n } from '@lingui/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRail } from '@/features/sidebar/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import type { WorktreeCleanup } from '@/lib/ipc'
import { DAY_MS } from './constants'
import { deleteWorktreeOfDeletedThread, restoreWorktree, watchWorktreeCleanup } from './utils'

const { ipc, settings, held } = vi.hoisted(() => ({
  ipc: {
    worktreeCleanup: vi.fn<(root: string, path: string, rule: string) => Promise<WorktreeCleanup>>(),
    worktreeCreate: vi.fn(),
    worktreeRemove: vi.fn(),
    gitBranches: vi.fn(),
    gitCheckout: vi.fn(),
    snapshotsPrune: () => Promise.resolve()
  },
  settings: {
    worktreeDeleteMerged: false,
    worktreeDeleteInactive: false,
    worktreeDeleteWithThread: true,
    worktreeInactiveDays: 30,
    worktreeWhenSettled: 'remove',
    worktreeSettledDays: 14,
    worktreeLocation: '',
    worktreeFromRemote: true,
    worktreeBranchPrefix: 'mood/',
    keepMainUpToDate: false
  },
  held: new Set<string>()
}))

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock('@/lib/ipc', () => ({ ipc }))
vi.mock('@/features/settings/store', () => ({
  useSettings: { getState: () => settings, subscribe: () => () => undefined }
}))
vi.mock('@/features/jobs/store', () => ({ isHeldByJob: (id: string) => held.has(id) }))
vi.mock('@/features/git/utils', () => ({ startCommit: vi.fn() }))
vi.mock('@/features/terminal/utils', () => ({ commandInput: vi.fn(), openCommandTab: vi.fn() }))
vi.mock('@/features/shell/store', () => ({ useLayout: {} }))
vi.mock('@/features/workspace/utils', () => ({ lastActivityAt: () => 0 }))

const NOW = 100 * DAY_MS
const ago = (days: number) => NOW - days * DAY_MS

const project = { id: 'p', name: 'p', path: '/repo' } as unknown as Project

const thread = (id: string, folder: string, extra: Partial<Thread> = {}) =>
  ({
    id,
    projectId: 'p',
    title: id,
    items: [],
    updatedAt: 0,
    turnStartedAt: null,
    settledAt: ago(20),
    archivedAt: null,
    pinnedAt: null,
    worktree: { base: 'main', branch: `mood/${folder}`, root: `/w/${folder}`, path: `/w/${folder}` },
    ...extra
  }) as unknown as Thread

const load = (...threads: Array<Thread>) =>
  useWorkspace.setState({ projects: [project], threads, activeProjectKey: null, viewingThreadId: null })

const find = (id: string) => useWorkspace.getState().threads.find((item) => item.id === id)

// One launch check; the hourly timer is stopped before it can fire.
const cleaned = async () => {
  ipc.worktreeCleanup.mockClear()
  const stop = watchWorktreeCleanup()
  await vi.advanceTimersByTimeAsync(0)
  stop()
  return ipc.worktreeCleanup.mock.calls.map(([, path, rule]) => `${path} ${rule}`)
}

i18n.loadAndActivate({ locale: 'en', messages: {} })

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  Object.assign(settings, { worktreeWhenSettled: 'remove', worktreeSettledDays: 14, worktreeDeleteMerged: false })
  held.clear()
  useRail.setState({ pinnedWorktrees: [] })
  ipc.worktreeCleanup.mockResolvedValue({ kind: 'removed' })
})

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

describe('cleaning up settled worktrees', () => {
  it('counts the days from the last thread that was settled', async () => {
    load(thread('a', 'x', { settledAt: ago(40) }), thread('b', 'x', { settledAt: ago(13) }))
    expect(await cleaned()).toEqual([])
    load(thread('a', 'x', { settledAt: ago(40) }), thread('b', 'x', { settledAt: ago(14) }))
    expect(await cleaned()).toEqual(['/w/x pushed'])
  })

  it('stops the count when a thread is restored, and starts again when it is settled', async () => {
    load(thread('a', 'x', { settledAt: null }), thread('b', 'x'))
    expect(await cleaned()).toEqual([])
    load(thread('a', 'x', { settledAt: ago(1) }), thread('b', 'x'))
    expect(await cleaned()).toEqual([])
  })

  it('takes the number of days from the setting, and only while it removes', async () => {
    load(thread('a', 'x', { settledAt: ago(3) }))
    settings.worktreeSettledDays = 3
    settings.worktreeWhenSettled = 'ask'
    expect(await cleaned()).toEqual([])
    settings.worktreeWhenSettled = 'remove'
    expect(await cleaned()).toEqual(['/w/x pushed'])
  })

  it('keeps a worktree with a running thread, a job or a guest that is open', async () => {
    held.add('job')
    load(
      thread('run', 'run', { turnStartedAt: 5 }),
      thread('job', 'job'),
      thread('host', 'shared'),
      thread('guest', 'none', { worktree: undefined, cwd: '/w/shared/app', settledAt: null }),
      thread('archived', 'archived', { settledAt: null, archivedAt: ago(20) })
    )
    expect(await cleaned()).toEqual([])
  })

  it('lets a pin keep the worktree from every rule', async () => {
    settings.worktreeDeleteMerged = true
    load(thread('a', 'x'), thread('b', 'y', { settledAt: null, pinnedAt: 1 }), thread('c', 'z', { settledAt: null }))
    const worktree = { base: 'main', branch: 'mood/x', root: '/w/x', path: '/w/x' }
    useRail.getState().pinWorktree('p', worktree)
    expect(await cleaned()).toEqual(['/w/z merged'])
    await deleteWorktreeOfDeletedThread(thread('gone', 'x'), undefined)
    load()
    await deleteWorktreeOfDeletedThread(thread('gone', 'x'), undefined)
    expect(ipc.worktreeCleanup).toHaveBeenCalledTimes(1)
  })

  it('lets the threads remember the worktree, a guest too', async () => {
    load(thread('a', 'x'), thread('guest', 'none', { worktree: undefined, cwd: '/w/x' }))
    await cleaned()
    for (const id of ['a', 'guest']) {
      expect(find(id)?.worktree).toBeUndefined()
      expect(find(id)?.cwd).toBeUndefined()
      expect(find(id)?.removedWorktree).toEqual({ base: 'main', branch: 'mood/x' })
    }
  })
})

describe('restoreWorktree', () => {
  const removed = { base: 'main', branch: 'mood/x-k3' }
  const without = (id: string) => thread(id, 'x', { worktree: undefined, removedWorktree: removed })
  const branch = (name: string, worktreePath: string | null = null) => ({ name, isRemote: false, worktreePath })

  beforeEach(() => {
    ipc.worktreeCreate.mockImplementation((_root, _project, name: string) => {
      const folder = `/w/${name.split('/').at(-1)}`
      return Promise.resolve({ branch: name, path: folder, root: folder })
    })
    ipc.worktreeRemove.mockResolvedValue({ branchDeleted: true })
    ipc.gitCheckout.mockResolvedValue(undefined)
    ipc.gitBranches.mockResolvedValue({ branches: [branch('main'), branch(removed.branch)] })
  })

  it('makes it again on its own branch and gives it back to every thread that had it', async () => {
    load(without('a'), without('b'), thread('c', 'other'))
    const [first, second] = await Promise.all([
      restoreWorktree('a', project, removed),
      restoreWorktree('b', project, removed)
    ])
    expect(first).toEqual(second)
    expect(ipc.worktreeCreate).toHaveBeenCalledTimes(1)
    const [, , standIn, from] = ipc.worktreeCreate.mock.calls[0] ?? []
    expect(standIn).toMatch(/^again-.+\/x-k3$/)
    expect(from).toBe('mood/x-k3')
    expect(ipc.gitCheckout).toHaveBeenCalledWith('/w/x-k3', 'mood/x-k3')
    expect(ipc.worktreeRemove).toHaveBeenCalledWith('/repo', '', standIn, 'mood/x-k3', false)
    for (const id of ['a', 'b']) {
      expect(find(id)?.worktree).toEqual({ base: 'main', branch: 'mood/x-k3', path: '/w/x-k3', root: '/w/x-k3' })
      expect(find(id)?.removedWorktree).toBeUndefined()
    }
    expect(find('c')?.worktree?.path).toBe('/w/other')
  })

  it('takes a new branch when its own is checked out elsewhere, and its old name when it is gone', async () => {
    load(without('a'))
    ipc.gitBranches.mockResolvedValue({ branches: [branch(removed.branch, '/repo')] })
    await restoreWorktree('a', project, removed)
    expect(ipc.worktreeCreate.mock.calls[0]?.slice(2, 4)).toEqual([expect.stringMatching(/^mood\/x-k3-/), 'mood/x-k3'])
    expect(ipc.gitCheckout).not.toHaveBeenCalled()

    load(without('a'))
    ipc.gitBranches.mockResolvedValue({ branches: [branch('main')] })
    await restoreWorktree('a', project, removed)
    expect(ipc.worktreeCreate.mock.calls[1]?.slice(2, 4)).toEqual(['mood/x-k3', 'main'])
  })

  it('leaves nothing behind when the branch cannot be checked out', async () => {
    load(without('a'))
    ipc.gitCheckout.mockRejectedValue(new Error('locked'))
    await expect(restoreWorktree('a', project, removed)).rejects.toThrow('locked')
    expect(ipc.worktreeRemove.mock.calls[0]?.[1]).toBe('/w/x-k3')
    expect(find('a')?.removedWorktree).toEqual(removed)
  })
})
