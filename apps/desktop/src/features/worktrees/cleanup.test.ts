import '@/lib/page-stub'
import { i18n } from '@lingui/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEditor } from '@/features/editor/store'
import { useRail } from '@/features/sidebar/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import type { InUse, WorktreeCleanup } from '@/lib/ipc'
import { CLEANUP_INTERVAL_MS, DAY_MS } from './constants'
import { watchInUseElsewhere } from './in-use'
import { holdRemovalsWhile } from './removal'
import {
  deleteWorktreeOfDeletedThread,
  mergeThreadWorktree,
  removeThreadWorktree,
  restoreWorktree,
  watchWorktreeCleanup
} from './utils'

const { ipc, settings, held, busy, tellInUse, onSettings } = vi.hoisted(() => ({
  ipc: {
    worktreeCleanup: vi.fn<(root: string, path: string, rule: string) => Promise<WorktreeCleanup>>(),
    worktreeCreate: vi.fn(),
    worktreeRemove: vi.fn(),
    gitBranches: vi.fn(),
    gitCheckout: vi.fn(),
    snapshotsPrune: () => Promise.resolve(),
    onInUse: (listener: (payload: InUse) => void) => {
      tellInUse.current = listener
      return Promise.resolve(() => undefined)
    },
    inUseSend: () => Promise.resolve()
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
  held: new Set<string>(),
  busy: [] as Array<string>,
  tellInUse: { current: (_payload: InUse): void => undefined },
  onSettings: { current: (_state: unknown, _previous: unknown): void => undefined }
}))

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock('@/lib/ipc', () => ({ ipc }))
vi.mock('@/features/settings/store', () => ({
  useSettings: {
    getState: () => settings,
    subscribe: (listener: (state: unknown, previous: unknown) => void) => {
      onSettings.current = listener
      return () => undefined
    }
  }
}))
vi.mock('@/features/jobs/store', () => ({
  isHeldByJob: (id: string) => held.has(id),
  useJobs: { getState: () => ({ jobs: [] }) }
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

const NOW = 100 * DAY_MS
const ago = (days: number) => NOW - days * DAY_MS

const project = { id: 'p', name: 'p', path: '/repo' } as unknown as Project

const thread = (id: string, folder: string, extra: Partial<Thread> = {}) =>
  ({
    id,
    projectId: 'p',
    title: id,
    items: [],
    queue: [],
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
  busy.length = 0
  useEditor.setState({ dirty: {} })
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

  it('waits for the next hour when the rule is chosen, and leaves it out when another one is turned on', async () => {
    load(thread('a', 'x'), thread('b', 'y', { settledAt: null }))
    const before = { ...settings, worktreeWhenSettled: 'ask' }
    settings.worktreeWhenSettled = 'ask'
    const stop = watchWorktreeCleanup()
    settings.worktreeWhenSettled = 'remove'
    onSettings.current({ ...settings }, before)
    await vi.advanceTimersByTimeAsync(0)
    expect(ipc.worktreeCleanup).not.toHaveBeenCalled()
    settings.worktreeDeleteMerged = true
    onSettings.current({ ...settings }, { ...settings, worktreeDeleteMerged: false })
    await vi.advanceTimersByTimeAsync(0)
    expect(ipc.worktreeCleanup.mock.calls.map(([, path, rule]) => `${path} ${rule}`)).toEqual([
      '/w/x merged',
      '/w/y merged'
    ])
    ipc.worktreeCleanup.mockClear()
    settings.worktreeDeleteMerged = false
    load(thread('a', 'x'))
    await vi.advanceTimersByTimeAsync(CLEANUP_INTERVAL_MS)
    expect(ipc.worktreeCleanup.mock.calls.map(([, path, rule]) => `${path} ${rule}`)).toEqual(['/w/x pushed'])
    stop()
  })

  it('leaves the worktree of a sub-thread that closed by itself, until somebody settles the last thread', async () => {
    const closed = { settledAt: ago(20), autoClosedAt: ago(20) }
    load(thread('sub', 'x', closed), thread('early', 'y', closed), thread('parent', 'y', { settledAt: ago(15) }))
    expect(await cleaned()).toEqual(['/w/y pushed'])
    load(thread('sub', 'x', { settledAt: ago(16), autoClosedAt: ago(20) }))
    expect(await cleaned()).toEqual(['/w/x pushed'])
  })

  it('keeps a remade worktree from the merged rule until its branch moves or its threads are settled', async () => {
    settings.worktreeDeleteMerged = true
    const worktree = { base: 'main', branch: 'mood/x', root: '/w/x', path: '/w/x', remadeAt: 5 }
    const tip = (committedAt: number) =>
      ipc.gitBranches.mockResolvedValue({ branches: [{ name: 'mood/x', isRemote: false, committedAt }] })
    tip(5)
    load(thread('a', 'x', { settledAt: null, worktree }))
    expect(await cleaned()).toEqual([])
    load(thread('a', 'x', { settledAt: ago(1), worktree }))
    expect(await cleaned()).toEqual(['/w/x merged'])
    tip(6)
    load(thread('a', 'x', { settledAt: null, worktree }))
    expect(await cleaned()).toEqual(['/w/x merged'])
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

  it('keeps a worktree with a busy terminal or unsaved text, in any window', async () => {
    settings.worktreeDeleteMerged = true
    load(thread('a', 'x'), thread('b', 'xy'))
    busy.push('/w/x/app')
    expect(await cleaned()).toEqual(['/w/xy pushed'])
    busy.length = 0
    load(thread('a', 'x'))
    const { groups } = useEditor.getState()
    useEditor.getState().openFile('/w/x/a.ts')
    useEditor.getState().setDirty('/w/x/a.ts', true)
    expect(await cleaned()).toEqual([])
    await deleteWorktreeOfDeletedThread(thread('gone', 'x'), undefined)
    load()
    await deleteWorktreeOfDeletedThread(thread('gone', 'x'), undefined)
    expect(ipc.worktreeCleanup).not.toHaveBeenCalled()
    useEditor.setState({ groups, dirty: {} })

    load(thread('a', 'x'))
    const stop = watchInUseElsewhere()
    tellInUse.current({ windowKey: 'p', paths: ['/w/x/b.ts'], open: [] })
    expect(await cleaned()).toEqual([])
    tellInUse.current({ windowKey: 'p', paths: [], open: [] })
    expect(await cleaned()).toEqual(['/w/x pushed'])
    stop()
  })

  it('looks again right before the removal', async () => {
    load(thread('a', 'x'), thread('b', 'y'))
    ipc.worktreeCleanup.mockImplementation(() => {
      busy.push('/w/y')
      return Promise.resolve({ kind: 'removed' })
    })
    expect(await cleaned()).toEqual(['/w/x pushed'])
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

  it('deletes and merges nothing while the changes of its last run are read', async () => {
    load(thread('a', 'x'))
    await holdRemovalsWhile('/w/x', async () => {
      expect(await cleaned()).toEqual([])
      expect(await removeThreadWorktree('a', { force: true })).toContain('last run')
      expect(await mergeThreadWorktree('a', false)).toBeNull()
    })
    expect(ipc.worktreeRemove).not.toHaveBeenCalled()
    expect(await cleaned()).toEqual(['/w/x pushed'])
  })

  it('lets the threads remember the worktree, a guest too, but not one that runs on another computer', async () => {
    const guest = { worktree: undefined, cwd: '/w/x' }
    load(thread('a', 'x'), thread('guest', 'none', guest), thread('away', 'none', { ...guest, runsOn: 'e' }))
    await cleaned()
    expect(find('away')).toMatchObject({ runsOn: 'e' })
    expect(find('away')?.removedWorktree).toBeUndefined()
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
  const branch = (name: string, worktreePath: string | null = null) => ({
    name,
    isRemote: false,
    worktreePath,
    committedAt: 7
  })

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
      expect(find(id)?.worktree).toEqual({
        base: 'main',
        branch: 'mood/x-k3',
        path: '/w/x-k3',
        root: '/w/x-k3',
        remadeAt: 7
      })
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

  it('starts from the default branch when the base is gone too, and only then', async () => {
    const missing = new Error('The branch old does not exist')
    const gone = { base: 'old', branch: 'mood/x-k3' }
    const start = (from: string) => {
      ipc.worktreeCreate.mockClear()
      ipc.worktreeCreate.mockImplementation((_root, _project, name: string, base: string) =>
        base === from ? Promise.resolve({ branch: name, path: '/w/x-k3', root: '/w/x-k3' }) : Promise.reject(missing)
      )
    }
    start('main')
    load(without('a'))
    ipc.gitBranches.mockResolvedValue({ defaultBranch: 'main', branches: [branch('main')] })
    const { notice } = await restoreWorktree('a', project, gone)
    expect(notice).toContain('default branch main')
    expect(find('a')?.worktree).toMatchObject({ base: 'main', branch: 'mood/x-k3' })

    start('origin/main')
    const remote = { ...branch('origin/main'), isRemote: true }
    ipc.gitBranches.mockResolvedValue({ defaultBranch: 'main', branches: [remote] })
    await restoreWorktree('a', project, gone)
    expect(find('a')?.worktree?.base).toBe('main')

    start('nothing')
    ipc.gitBranches.mockResolvedValue({ defaultBranch: 'main', branches: [branch('main'), branch('old')] })
    await expect(restoreWorktree('a', project, gone)).rejects.toThrow('old does not exist')
    expect(ipc.worktreeCreate).toHaveBeenCalledTimes(1)
  })

  it('takes a free folder when something is left at the old one', async () => {
    const taken = (name: string) => name.split('/').at(-1) === 'x-k3'
    ipc.worktreeCreate.mockImplementation((_root, _project, name: string) => {
      if (taken(name)) return Promise.reject(new Error('A folder already exists at /w/x-k3'))
      const folder = `/w/${name.split('/').at(-1)}`
      return Promise.resolve({ branch: name, path: folder, root: folder })
    })
    load(without('a'))
    const { path, notice } = await restoreWorktree('a', project, removed)
    expect(path).toMatch(/^\/w\/x-k3-.+/)
    expect(notice).toContain('old folder is still there')
    expect(ipc.gitCheckout).toHaveBeenCalledWith(path, 'mood/x-k3')
    expect(ipc.worktreeRemove.mock.calls.map(([, target]) => target)).toEqual([''])

    ipc.gitBranches.mockResolvedValue({ defaultBranch: 'main', branches: [branch('main')] })
    await restoreWorktree('a', project, removed)
    expect(find('a')?.worktree?.branch).toMatch(/^mood\/x-k3-.+/)
  })

  it('leaves nothing behind when the branch cannot be checked out', async () => {
    load(without('a'))
    ipc.gitCheckout.mockRejectedValue(new Error('locked'))
    await expect(restoreWorktree('a', project, removed)).rejects.toThrow('locked')
    expect(ipc.worktreeRemove.mock.calls[0]?.[1]).toBe('/w/x-k3')
    expect(find('a')?.removedWorktree).toEqual(removed)
  })
})
