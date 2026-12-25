import '@/lib/page-stub'
import { i18n } from '@lingui/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEditor } from '@/features/editor/store'
import { useGit } from '@/features/git/store'
import { useRail } from '@/features/sidebar/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId, Thread } from '@/features/workspace/types'
import type { InUse, WorktreeCleanup, WorktreeUsage } from '@/lib/ipc'
import { CLEANUP_INTERVAL_MS, UNUSED_IDLE_MS } from './constants'
import { watchInUseElsewhere } from './in-use'
import { removalOf } from './removal'
import { watchSettledWorktrees } from './settled'
import { noticeEdit, watchUnusedWorktrees } from './unused'
import { deleteWorktreeOfDeletedThread, offerWorktreeCleanup, restoreWorktree, watchWorktreeCleanup } from './utils'

const { ipc, settings, held, busy, open, tellInUse, terminal, toast } = vi.hoisted(() => ({
  ipc: {
    worktreeCleanup: vi.fn<(root: string, path: string, rule: unknown) => Promise<WorktreeCleanup>>(),
    worktreeUsage: vi.fn<(root: string, path: string, branch: string, start: string) => Promise<WorktreeUsage>>(),
    worktreeBringBack: vi.fn(),
    worktreeCreate: vi.fn(),
    gitBranches: vi.fn(),
    snapshotsPrune: vi.fn(() => Promise.resolve()),
    onInUse: (listener: (payload: InUse) => void) => {
      tellInUse.current = listener
      return Promise.resolve(() => undefined)
    },
    inUseSend: () => Promise.resolve()
  },
  settings: {
    worktreeDeleteMerged: false,
    worktreeDeleteInactive: false,
    worktreeDeleteWithThread: false,
    worktreeInactiveDays: 30,
    worktreeWhenSettled: 'ask',
    worktreeSettledDays: 0,
    worktreeLocation: '',
    worktreeBranchPrefix: 'mood/'
  },
  held: new Set<string>(),
  busy: [] as Array<string>,
  open: [] as Array<string>,
  tellInUse: { current: (_payload: InUse): void => undefined },
  terminal: { listeners: new Set<() => void>(), closed: [] as Array<string> },
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() })
}))

vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/ipc', () => ({ ipc }))
vi.mock('@/features/settings/store', () => ({
  useSettings: { getState: () => settings, subscribe: () => () => undefined },
  useSettingsPage: { getState: () => ({ open: vi.fn() }) }
}))
vi.mock('@/features/jobs/store', () => ({
  isHeldByJob: (id: string) => held.has(id),
  useJobs: { getState: () => ({ jobs: [] }) }
}))
vi.mock('@/features/git/utils', () => ({ startCommit: vi.fn() }))
vi.mock('@/features/terminal/utils', () => ({
  commandInput: (command: string) => command,
  openCommandTab: () => ({ tabId: 'setup-tab', paneId: 'setup-pane' }),
  askToClose: ({ id }: { id: string }) => terminal.closed.push(id),
  busyFolders: () => busy,
  openFolders: () => open,
  onTerminalActivity: (listener: () => void) => {
    terminal.listeners.add(listener)
    return () => terminal.listeners.delete(listener)
  }
}))
vi.mock('@/features/shell/store', () => ({ useLayout: {} }))
vi.mock('@/features/workspace/utils', () => ({
  lastActivityAt: (thread: Thread) => thread.lastTurnEndedAt ?? thread.updatedAt
}))

const NOW = 1_000 * UNUSED_IDLE_MS
const START = 'a'.repeat(40)
const TARGET = '/w/x'
const RULE = { unused: { branch: 'mood/x', start: START } }

const project = { id: 'p', name: 'p', path: '/repo', worktreeSetup: 'pnpm install' } as unknown as Project

const worktree = (extra: Partial<Thread['worktree']> = {}) => ({
  base: 'main',
  branch: 'mood/x',
  root: TARGET,
  path: TARGET,
  start: START,
  unused: true as const,
  ...extra
})

const thread = (id: string, extra: Partial<Thread> = {}) =>
  ({
    id,
    projectId: 'p',
    title: id,
    items: [],
    queue: [],
    subThreads: [],
    updatedAt: 0,
    lastTurnEndedAt: NOW - 2 * UNUSED_IDLE_MS,
    turnStartedAt: null,
    settledAt: null,
    archivedAt: null,
    pinnedAt: null,
    worktree: worktree(),
    ...extra
  }) as unknown as Thread

const load = (...threads: Array<Thread>) =>
  useWorkspace.setState({ projects: [project], threads, activeProjectKey: null, viewingThreadId: null })

const find = (id: string) => useWorkspace.getState().threads.find((item) => item.id === id)

const patch = (id: string, changes: Partial<Thread>) =>
  useWorkspace.setState((state) => ({
    threads: state.threads.map((item) => (item.id === id ? { ...item, ...changes } : item))
  }))

const removals = () => ipc.worktreeCleanup.mock.calls

const flush = () => vi.advanceTimersByTimeAsync(0)

const hourly = async () => {
  ipc.worktreeCleanup.mockClear()
  const stop = watchWorktreeCleanup()
  await flush()
  stop()
  return removals().length
}

i18n.loadAndActivate({ locale: 'en', messages: {} })

let stop = () => {}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  held.clear()
  busy.length = 0
  open.length = 0
  terminal.closed.length = 0
  settings.worktreeDeleteWithThread = false
  useRail.setState({ pinnedWorktrees: [] })
  useGit.setState({ root: null, status: null, busy: null })
  ipc.worktreeCleanup.mockResolvedValue({ kind: 'removed' })
  ipc.worktreeUsage.mockResolvedValue({ kind: 'unused' })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  stop()
  stop = () => {}
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('removing unused worktrees', () => {
  it('takes one whose threads were all idle for 30 minutes, whatever the other rules say', async () => {
    load(thread('a'), thread('b', { lastTurnEndedAt: NOW - UNUSED_IDLE_MS + 1 }))
    expect(await hourly()).toBe(0)
    load(thread('a'), thread('b', { lastTurnEndedAt: NOW - UNUSED_IDLE_MS }))
    expect(await hourly()).toBe(1)
    expect(removals()).toEqual([['/repo', TARGET, RULE]])
    const exact = { root: TARGET, start: START }
    for (const id of ['a', 'b']) {
      expect(find(id)?.worktree).toBeUndefined()
      expect(find(id)?.removedWorktree).toEqual({ base: 'main', branch: 'mood/x', exact })
    }
    expect(toast).not.toHaveBeenCalled()
  })

  it('leaves alone one that has changes, or whose start was never kept', async () => {
    load(thread('a', { worktree: worktree({ unused: undefined }) }))
    expect(await hourly()).toBe(0)
    load(thread('a', { settledAt: 1, worktree: worktree({ unused: undefined, start: undefined }) }))
    expect(await hourly()).toBe(0)
  })

  const uses: Array<[string, () => unknown]> = [
    ['a running turn', () => patch('a', { turnStartedAt: 1 })],
    ['a queued prompt', () => patch('a', { queue: [{ id: 'q' }] } as unknown as Partial<Thread>)],
    ['a turn that goes on after a limit', () => patch('a', { limit: { hitAt: 1, resetsAt: 2, resumeAt: 2 } })],
    ['a side question', () => patch('a', { subThreads: [{ status: 'running' }] } as unknown as Partial<Thread>)],
    ['work not merged into its parent', () => patch('a', { parent: { unmerged: 2 } } as unknown as Partial<Thread>)],
    [
      'a running sub-thread with a worktree of its own',
      () => patch('other', { turnStartedAt: 1, parent: { threadId: 'a' } } as unknown as Partial<Thread>)
    ],
    ['a guest that runs in its folder', () => patch('other', { turnStartedAt: 1, cwd: `${TARGET}/app` })],
    ['a job that waits', () => held.add('a')],
    ['a pinned thread', () => patch('a', { pinnedAt: 1 })],
    ['a pinned worktree', () => useRail.getState().pinWorktree('p', { ...worktree(), path: TARGET })],
    ['a busy terminal', () => busy.push(TARGET)],
    ['a shell at its prompt', () => open.push(`${TARGET}/app`)],
    ['a git action', () => useGit.setState({ root: TARGET, busy: 'commit' as never })]
  ]

  it.each(uses)('keeps it for %s', async (_name, use) => {
    load(thread('a'), thread('other', { worktree: undefined }))
    use()
    expect(await hourly()).toBe(0)
    expect(find('a')?.worktree?.unused).toBe(true)
  })

  it('keeps it for a file that is only open, here or in an IDE window, and for an IDE window on it', async () => {
    load(thread('a'))
    const { groups } = useEditor.getState()
    useEditor.getState().openFile(`${TARGET}/a.ts`)
    expect(await hourly()).toBe(0)
    useEditor.setState({ groups })
    const stopListening = watchInUseElsewhere()
    tellInUse.current({ windowKey: 'p', paths: [], open: [`${TARGET}/b.ts`] })
    expect(await hourly()).toBe(0)
    tellInUse.current({ windowKey: 'p', paths: [], open: [TARGET] })
    expect(await hourly()).toBe(0)
    tellInUse.current({ windowKey: 'p', paths: [], open: [] })
    expect(await hourly()).toBe(1)
    stopListening()
  })

  it('shows it again when the check in Rust finds a use, and when that check fails', async () => {
    for (const answer of [
      () => Promise.resolve<WorktreeCleanup>({ kind: 'used', by: 'commits' }),
      () => Promise.reject(new Error('git broke'))
    ]) {
      ipc.worktreeCleanup.mockImplementationOnce(answer)
      load(thread('a'))
      await hourly()
      expect(find('a')?.worktree).toEqual({ ...worktree(), unused: undefined })
    }
  })

  it('shows work done by hand in one that has to stay or is not due yet', async () => {
    for (const reason of [{ pinnedAt: 1 }, { lastTurnEndedAt: NOW }]) {
      load(thread('a', reason))
      ipc.worktreeUsage.mockResolvedValueOnce({ kind: 'used', by: 'files' })
      expect(await hourly()).toBe(0)
      expect(find('a')?.worktree).toEqual({ ...worktree(), unused: undefined })
    }
  })

  it('shows one that nobody can check, because a thread on it has no project', async () => {
    const guest = thread('b', { projectId: null, worktree: undefined, cwd: TARGET })
    for (const threads of [
      [thread('a', { projectId: null })],
      [thread('a', { projectId: 'removed' as ProjectId })],
      [thread('a'), guest]
    ]) {
      load(...threads)
      expect(await hourly()).toBe(0)
      expect(find('a')?.worktree).toEqual({ ...worktree(), unused: undefined })
    }
  })

  it('lets a guest get it back when the thread it belongs to is deleted during the removal', async () => {
    const guest = thread('guest', { worktree: undefined, cwd: TARGET })
    const removedWorktree = { base: 'main', branch: 'mood/x', exact: { root: TARGET, start: START } }
    load(thread('a'), guest)
    ipc.worktreeCleanup.mockImplementationOnce(() => {
      useWorkspace.setState({ threads: [guest] })
      return Promise.resolve({ kind: 'removed' })
    })
    await hourly()
    expect(find('guest')?.removedWorktree).toEqual(removedWorktree)
    expect(find('guest')?.cwd).toBeUndefined()

    load()
    ipc.worktreeCleanup.mockImplementationOnce(() => {
      useWorkspace.setState({ threads: [guest] })
      return Promise.resolve({ kind: 'removed' })
    })
    await deleteWorktreeOfDeletedThread(thread('a'), undefined)
    expect(find('guest')?.removedWorktree).toEqual(removedWorktree)
  })

  it('stays hidden while only a process keeps it, and goes later', async () => {
    ipc.worktreeCleanup.mockResolvedValueOnce({ kind: 'used', by: 'process' })
    load(thread('a'))
    await hourly()
    expect(find('a')?.worktree?.unused).toBe(true)
    await hourly()
    expect(find('a')?.worktree).toBeUndefined()
  })

  it('goes back to the branch when it moved during the removal', async () => {
    ipc.worktreeCleanup.mockResolvedValueOnce({ kind: 'branchKept' })
    load(thread('a'))
    await hourly()
    expect(find('a')?.removedWorktree).toEqual({ base: 'main', branch: 'mood/x' })
  })

  it('keeps the turn snapshots, so a turn can still be rolled back', async () => {
    const items = [{ kind: 'user', id: 'u', fileSnapshot: { kind: 'turn', turn: 1 } }] as unknown as Thread['items']
    load(thread('a', { items }))
    await hourly()
    expect(find('a')?.removedWorktree).toBeDefined()
    expect(find('a')?.items).toEqual(items)
    expect(ipc.snapshotsPrune).not.toHaveBeenCalled()

    load(thread('a', { items, runsOn: 'studio' }))
    await hourly()
    expect(find('a')?.removedWorktree).toBeUndefined()
    expect(find('a')?.items).toMatchObject([{ fileSnapshot: { kind: 'none' } }])
  })

  it('takes the branch too when its thread is deleted, also when other worktrees are kept then', async () => {
    load()
    await deleteWorktreeOfDeletedThread(thread('gone'), undefined)
    expect(removals()).toEqual([['/repo', TARGET, RULE]])
    ipc.worktreeCleanup.mockClear()
    await deleteWorktreeOfDeletedThread(thread('gone', { worktree: worktree({ unused: undefined }) }), undefined)
    expect(removals()).toEqual([])
  })
})

describe('watchUnusedWorktrees', () => {
  it('checks after a turn and removes at the 30 minute mark, not before', async () => {
    load(thread('a', { turnStartedAt: NOW - 5, worktree: worktree({ unused: undefined }) }))
    stop = watchUnusedWorktrees()
    patch('a', { turnStartedAt: null, lastTurnEndedAt: NOW })
    await flush()
    expect(ipc.worktreeUsage.mock.calls).toEqual([['/repo', TARGET, 'mood/x', START]])
    expect(find('a')?.worktree?.unused).toBe(true)
    await vi.advanceTimersByTimeAsync(UNUSED_IDLE_MS - 1)
    expect(removals()).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(removals()).toEqual([['/repo', TARGET, RULE]])
    await vi.advanceTimersByTimeAsync(CLEANUP_INTERVAL_MS * 3)
    expect(ipc.worktreeUsage).toHaveBeenCalledTimes(1)
  })

  it('shows one that a turn changed, and one it cannot read', async () => {
    for (const answer of [
      () => Promise.resolve<WorktreeUsage>({ kind: 'used', by: 'files' }),
      () => Promise.reject(new Error('git broke'))
    ]) {
      ipc.worktreeUsage.mockImplementationOnce(answer)
      load(thread('a', { turnStartedAt: 1 }))
      stop = watchUnusedWorktrees()
      patch('a', { turnStartedAt: null, lastTurnEndedAt: NOW })
      await flush()
      stop()
      expect(find('a')?.worktree?.unused).toBeUndefined()
    }
  })

  it('shows it at the first edit, a file in the Git tab or a command that ended in its terminal', async () => {
    const signs = [
      () => noticeEdit('a'),
      () => useGit.setState({ root: `${TARGET}/app`, status: { files: [{ path: 'a', code: '??' }] } as never }),
      () => {
        for (const isBusy of [true, false]) {
          busy.length = 0
          if (isBusy) busy.push(TARGET)
          for (const listener of terminal.listeners) listener()
        }
      }
    ]
    for (const sign of signs) {
      load(thread('a', { turnStartedAt: 1, lastTurnEndedAt: NOW }))
      stop = watchUnusedWorktrees()
      await flush()
      ipc.worktreeUsage.mockResolvedValueOnce({ kind: 'used', by: 'files' })
      sign()
      await flush()
      stop()
      expect(find('a')?.worktree?.unused).toBeUndefined()
    }
  })

  it('removes it at once when its last thread is settled or archived, and asks nothing', async () => {
    for (const done of [{ settledAt: NOW }, { archivedAt: NOW }]) {
      ipc.worktreeCleanup.mockClear()
      load(thread('a', { lastTurnEndedAt: NOW }), thread('b', { lastTurnEndedAt: NOW }))
      const stops = [watchUnusedWorktrees(), watchSettledWorktrees()]
      patch('a', done)
      await flush()
      expect(removals()).toEqual([])
      patch('b', done)
      offerWorktreeCleanup('b')
      await flush()
      for (const end of stops) end()
      expect(removals()).toEqual([['/repo', TARGET, RULE]])
      expect(toast).not.toHaveBeenCalled()
    }
  })

  it('forgets a folder that a quit in the middle of a removal left behind', async () => {
    const gone = (branchKept: boolean) => {
      ipc.worktreeUsage.mockResolvedValueOnce({ kind: 'gone', branchKept })
      load(thread('a', { lastTurnEndedAt: NOW }))
      return hourly()
    }
    await gone(false)
    expect(find('a')?.removedWorktree?.exact).toEqual({ root: TARGET, start: START })
    await gone(true)
    expect(find('a')?.removedWorktree).toEqual({ base: 'main', branch: 'mood/x' })
    expect(removals()).toEqual([])
  })

  it('goes on showing one that only ignored files keep', async () => {
    const other = worktree({ root: '/w/ignored', path: '/w/ignored' })
    load(thread('a', { worktree: other }))
    ipc.worktreeCleanup.mockResolvedValueOnce({ kind: 'ignoredFiles', ignored: { count: 1, complete: true } })
    await hourly()
    expect(find('a')?.worktree?.unused).toBeUndefined()
    stop = watchUnusedWorktrees()
    patch('a', { turnStartedAt: 1 })
    patch('a', { turnStartedAt: null })
    await flush()
    expect(find('a')?.worktree?.unused).toBeUndefined()
  })
})

describe('bringing an unused worktree back', () => {
  const exact = { root: TARGET, start: START }
  const removed = { base: 'main', branch: 'mood/x', exact }
  const made = { branch: 'mood/x', path: TARGET, root: TARGET, start: START, copied: [] }

  it('makes it again as it was, without a word, and closes the old setup tab', async () => {
    ipc.worktreeBringBack.mockResolvedValue({ worktree: made, branchTaken: false, folderTaken: false })
    load(thread('a', { worktree: undefined, removedWorktree: removed }))
    await expect(restoreWorktree('a', project, removed)).resolves.toEqual({ path: TARGET, notice: null })
    expect(ipc.worktreeBringBack).toHaveBeenCalledWith('/repo', TARGET, 'mood/x', START)
    expect(find('a')?.worktree).toEqual(worktree())
    await hourly()
    expect(terminal.closed).toEqual(['setup-tab'])
  })

  it('says so when the branch or the folder was taken', async () => {
    const elsewhere = { ...made, branch: 'mood/x-2', path: '/w/x-2', root: '/w/x-2' }
    ipc.worktreeBringBack.mockResolvedValue({ worktree: elsewhere, branchTaken: true, folderTaken: true })
    load(thread('a', { worktree: undefined, removedWorktree: removed }))
    const { path, notice } = await restoreWorktree('a', project, removed)
    expect(path).toBe('/w/x-2')
    expect(notice).toContain('mood/x-2')
    expect(notice).toContain('/w/x-2')
  })

  it('starts from the base when the commit it started from is gone', async () => {
    ipc.worktreeBringBack.mockResolvedValue({ worktree: null, branchTaken: false, folderTaken: false })
    ipc.gitBranches.mockResolvedValue({ defaultBranch: 'main', branches: [] })
    ipc.worktreeCreate.mockResolvedValue(made)
    load(thread('a', { worktree: undefined, removedWorktree: removed }))
    const { notice } = await restoreWorktree('a', project, removed)
    expect(ipc.worktreeCreate.mock.calls[0]?.slice(2, 4)).toEqual(['mood/x', 'main'])
    expect(notice).toContain('main')
  })

  it('holds a turn that comes while it is removed', async () => {
    let finish = (_result: WorktreeCleanup) => {}
    ipc.worktreeCleanup.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    load(thread('a'))
    const removing = hourly()
    await flush()
    const [a] = useWorkspace.getState().threads
    const seen: Array<unknown> = []
    if (a) void removalOf(a)?.then(() => seen.push(find('a')?.removedWorktree))
    await flush()
    expect(seen).toEqual([])
    finish({ kind: 'removed' })
    await removing
    await flush()
    expect(seen).toEqual([removed])
  })
})
