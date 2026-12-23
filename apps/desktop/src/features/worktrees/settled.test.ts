import '@/lib/page-stub'
import { i18n } from '@lingui/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRail } from '@/features/sidebar/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import type { WorktreeCleanup } from '@/lib/ipc'
import { removalOf } from './removal'
import { removeSettledWorktrees, watchSettledWorktrees } from './settled'

const { cleanup, toast, settings, busy } = vi.hoisted(() => ({
  cleanup: vi.fn<(root: string, path: string, rule: string) => Promise<WorktreeCleanup>>(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }),
  settings: { worktreeWhenSettled: 'ask', worktreeSettledDays: 0 },
  busy: [] as Array<string>
}))

vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/ipc', () => ({ ipc: { worktreeCleanup: cleanup, snapshotsPrune: () => Promise.resolve() } }))
vi.mock('@/features/settings/store', () => ({
  useSettings: { getState: () => settings },
  useSettingsPage: { getState: () => ({ open: vi.fn() }) }
}))
vi.mock('@/features/git/utils', () => ({ startCommit: vi.fn() }))
vi.mock('@/features/terminal/utils', () => ({
  commandInput: vi.fn(),
  openCommandTab: vi.fn(),
  busyFolders: () => busy,
  onTerminalActivity: () => () => undefined
}))
vi.mock('@/features/shell/store', () => ({ useLayout: {} }))
vi.mock('@/features/workspace/utils', () => ({ lastActivityAt: () => 0 }))

const REMOVED: WorktreeCleanup = { kind: 'removed' }

const project = (id: string) => ({ id, name: id, path: `/repo/${id}` }) as unknown as Project

const thread = (id: string, projectId: string, extra: Partial<Thread> = {}) =>
  ({
    id,
    projectId,
    title: id,
    items: [],
    updatedAt: 0,
    turnStartedAt: null,
    settledAt: 1,
    archivedAt: null,
    pinnedAt: null,
    worktree: { base: 'main', branch: id, root: `/w/${id}`, path: `/w/${id}` },
    ...extra
  }) as unknown as Thread

const patch = (id: string, changes: Partial<Thread>) =>
  useWorkspace.setState((state) => ({
    threads: state.threads.map((item) => (item.id === id ? { ...item, ...changes } : item))
  }))

const find = (id: string) => useWorkspace.getState().threads.find((item) => item.id === id)

const worktreePath = (id: string) => find(id)?.worktree?.path ?? null

const load = (threads: Array<Thread>) =>
  useWorkspace.setState({ projects: [project('p'), project('q')], threads, activeProjectKey: null })

i18n.loadAndActivate({ locale: 'en', messages: {} })

beforeEach(() => {
  settings.worktreeWhenSettled = 'ask'
  settings.worktreeSettledDays = 0
  useRail.setState({ pinnedWorktrees: [] })
  cleanup.mockReset().mockResolvedValue(REMOVED)
})

afterEach(() => vi.clearAllMocks())

describe('removeSettledWorktrees', () => {
  it('forgets what was removed before a later one fails, and still removes the rest', async () => {
    load([thread('a', 'p'), thread('b', 'q'), thread('c', 'q')])
    cleanup.mockImplementation((_root, path) => {
      if (path !== '/w/b') return Promise.resolve(REMOVED)
      expect(worktreePath('a')).toBeNull()
      return Promise.reject(new Error('locked'))
    })

    const result = await removeSettledWorktrees(['/w/a', '/w/b', '/w/c'])

    expect(result.removed).toEqual(['/w/a', '/w/c'])
    expect(result.failed).toBe(true)
    expect(['a', 'b', 'c'].map(worktreePath)).toEqual([null, '/w/b', null])
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('leaves a worktree alone when a thread in it wakes while an earlier one is removed', async () => {
    load([thread('a', 'p'), thread('b', 'p')])
    cleanup.mockImplementation(() => {
      patch('b', { settledAt: null, turnStartedAt: 5 })
      return Promise.resolve(REMOVED)
    })

    const { removed } = await removeSettledWorktrees(['/w/a', '/w/b'])

    expect(removed).toEqual(['/w/a'])
    expect(cleanup.mock.calls).toEqual([['/repo/p', '/w/a', 'pushed']])
    expect(worktreePath('b')).toBe('/w/b')
  })

  it('holds a turn in the worktree being removed until its thread has left it', async () => {
    const guest = thread('guest', 'p', { worktree: undefined, cwd: '/w/a/app' })
    load([thread('a', 'p'), guest, thread('b', 'p')])
    let finish = (_result: WorktreeCleanup) => {}
    cleanup.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )

    const removing = removeSettledWorktrees(['/w/a'])
    const [a, b, sharer] = [find('a'), find('b'), find('guest')]
    if (!a || !b || !sharer) throw new Error('missing threads')
    const seen: Array<string | null> = []
    const turn = removalOf(a)?.then(() => seen.push(worktreePath('a')))
    expect(turn).toBeDefined()
    expect(removalOf(sharer)).not.toBeNull()
    expect(removalOf(b)).toBeNull()
    patch('a', { settledAt: null, turnStartedAt: 5 })
    await Promise.resolve()
    expect(seen).toEqual([])

    finish(REMOVED)
    await removing
    await turn
    expect(seen).toEqual([null])
    expect(find('guest')?.cwd).toBeUndefined()
    expect(removalOf(a)).toBeNull()
  })

  it('lets a held turn go on in the worktree when it was kept or the removal failed', async () => {
    load([thread('a', 'p')])
    const ignored = { count: 2, complete: true }
    cleanup.mockResolvedValueOnce({ kind: 'ignoredFiles', ignored }).mockRejectedValueOnce(new Error('no'))
    const [a] = useWorkspace.getState().threads
    if (!a) throw new Error('missing thread')

    for (const failed of [false, true]) {
      const removing = removeSettledWorktrees(['/w/a'])
      await expect(removalOf(a)).resolves.toBeUndefined()
      expect((await removing).failed).toBe(failed)
      expect(worktreePath('a')).toBe('/w/a')
    }
  })
})

describe('watchSettledWorktrees', () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('says nothing about worktrees that were settled at launch, in either mode', async () => {
    for (const mode of ['ask', 'remove']) {
      settings.worktreeWhenSettled = mode
      load([thread('old', 'p'), thread('new', 'p', { settledAt: null })])
      const stop = watchSettledWorktrees()
      patch('old', { title: 'renamed' })
      await flush()
      stop()
    }
    expect(toast).not.toHaveBeenCalled()
    expect(cleanup).not.toHaveBeenCalled()
  })

  it('asks once about the worktree whose last thread is settled', () => {
    load([thread('old', 'p'), thread('new', 'p', { settledAt: null })])
    const stop = watchSettledWorktrees()
    patch('new', { settledAt: 2 })
    patch('new', { title: 'renamed' })
    stop()
    expect(toast.mock.calls.map(([, options]) => options.id)).toEqual(['worktree-settled:/w/new'])
    expect(cleanup).not.toHaveBeenCalled()
  })

  it('leaves the worktree to the hourly cleanup when it waits some days, and a pinned one alone', async () => {
    load([thread('new', 'p', { settledAt: null }), thread('pinned', 'q', { settledAt: null })])
    useRail.getState().pinWorktree('q', { base: 'main', branch: 'pinned', root: '/w/pinned', path: '/w/pinned' })
    settings.worktreeWhenSettled = 'remove'
    settings.worktreeSettledDays = 14
    const stop = watchSettledWorktrees()
    patch('new', { settledAt: 2 })
    settings.worktreeSettledDays = 0
    patch('pinned', { settledAt: 2 })
    settings.worktreeWhenSettled = 'ask'
    patch('pinned', { settledAt: null })
    patch('pinned', { settledAt: 3 })
    await flush()
    stop()
    expect(cleanup).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
  })

  it('removes only the newly settled worktree when set to remove', async () => {
    settings.worktreeWhenSettled = 'remove'
    load([thread('old', 'p'), thread('new', 'p', { settledAt: null })])
    const stop = watchSettledWorktrees()
    patch('new', { settledAt: 2 })
    await flush()
    stop()
    expect(cleanup.mock.calls).toEqual([['/repo/p', '/w/new', 'pushed']])
    expect(worktreePath('old')).toBe('/w/old')
    expect(worktreePath('new')).toBeNull()
  })
})
