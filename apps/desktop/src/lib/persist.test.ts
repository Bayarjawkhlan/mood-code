import './page-stub'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PERSISTED_BOTS_KEYS, botsSnapshot, useBots } from '@/features/bots/store'
import { setupSnapshot, useSetup } from '@/features/setup/store'
import { useLayout } from '@/features/shell/store'
import { useWorkspace } from '@/features/workspace/store'
import type * as Ipc from './ipc'
import { hydrate, saveStateNow } from './persist'

const disk = vi.hoisted(() => ({
  calls: [] as Array<string>,
  isFull: true,
  readError: null as string | null,
  wasKept: false as boolean | null,
  state: { version: 7, workspace: {}, layout: { sidebarWidth: 333 } } as unknown
}))

vi.mock('./ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof Ipc>()
  const known: Record<string, () => unknown> = {
    loadState: () => {
      if (disk.readError) throw new Error(disk.readError)
      if (disk.state instanceof Error) throw disk.state
      return disk.state
    },
    stateWasKept: () => {
      if (disk.wasKept === null) throw new Error('Permission denied')
      return disk.wasKept
    },
    homeDir: () => '/home',
    keepOldState: () => {
      disk.calls.push('keep')
      if (disk.isFull) throw new Error('No space left on device')
    },
    backupState: () => disk.calls.push('moveAside'),
    saveState: () => disk.calls.push('save')
  }
  const answer = (name: string) => new Promise((resolve) => resolve(known[name]?.() ?? null))
  const ipc = new Proxy({}, { get: (_target, name: string) => () => answer(name) })
  return { ...actual, ipc }
})

beforeEach(() => {
  disk.calls = []
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

it('leaves a state from a newer version alone and saves nothing over it', async () => {
  const older = disk.state
  disk.state = { version: 1000, workspace: {}, layout: { sidebarWidth: 444 } }
  expect(await hydrate()).toContain('newer version')
  await expect(saveStateNow()).rejects.toThrow('not saved')
  expect(disk.calls).toEqual([])
  expect(useLayout.getState().sidebarWidth).not.toBe(444)
  disk.state = older
})

it('leaves a state it cannot read alone', async () => {
  disk.readError = 'Too many open files'
  expect(await hydrate()).toContain('Too many open files')
  await expect(saveStateNow()).rejects.toThrow('not saved')
  expect(disk.calls).toEqual([])
  disk.readError = null
})

it('keeps an older state it cannot copy, and saves nothing over it until it could', async () => {
  const notice = await hydrate()
  expect(useLayout.getState().sidebarWidth).toBe(333)
  expect(notice).toContain('No space left on device')
  expect(disk.calls).toEqual(['keep'])
  await expect(saveStateNow()).rejects.toThrow('No space left')
  expect(disk.calls).toEqual(['keep', 'keep'])

  disk.isFull = false
  await Promise.all([saveStateNow(), saveStateNow()])
  await saveStateNow()
  expect(disk.calls).toEqual(['keep', 'keep', 'keep', 'save', 'save', 'save'])
})

it('saves the bots whichever part of them changes', async () => {
  expect(new Set<string>(PERSISTED_BOTS_KEYS)).toEqual(new Set(Object.keys(botsSnapshot())))
  vi.useFakeTimers()
  for (const key of PERSISTED_BOTS_KEYS) {
    disk.calls = []
    useBots.setState((state) => ({ [key]: Array.isArray(state[key]) ? [] : {} }))
    await vi.advanceTimersByTimeAsync(1000)
    expect([key, disk.calls]).toEqual([key, ['save']])
  }
  vi.useRealTimers()
})

it('saves while the state never stops changing', async () => {
  vi.useFakeTimers()
  disk.calls = []
  for (let changes = 0; changes < 120; changes += 1) {
    useLayout.setState({ sidebarWidth: 200 + changes })
    await vi.advanceTimersByTimeAsync(100)
  }
  expect(disk.calls).toEqual(['save', 'save'])
  await vi.advanceTimersByTimeAsync(1000)
  expect(disk.calls).toEqual(['save', 'save', 'save'])
  vi.useRealTimers()
})

it('keeps the folders a Windows path names', async () => {
  const path = 'C:\\w\\x'
  const thread = { id: 't', projectId: 'p', title: 't', agent: 'claude', items: [], cwd: path }
  const worktree = { base: 'main', branch: 'mood/x', path }
  disk.isFull = false
  disk.state = {
    version: 8,
    workspace: { projects: [{ id: 'p', name: 'p', path: 'C:\\repo' }], threads: [{ ...thread, worktree }] }
  }
  await hydrate()
  expect(useWorkspace.getState().threads[0]).toMatchObject({ cwd: path, worktree: { path, root: path } })
})

it('reads where an unused worktree goes back to, and drops what it cannot trust', async () => {
  const start = 'a'.repeat(40)
  const worktree = { base: 'main', branch: 'mood/x', path: '/w/x', root: '/w/x' }
  const removed = { base: 'main', branch: 'mood/x' }
  const exact = { root: '/w/x', start }
  const threads = [
    { worktree: { ...worktree, start, unused: true } },
    { worktree },
    { worktree: { ...worktree, start: '--force', unused: true } },
    { removedWorktree: { ...removed, exact } },
    { removedWorktree: removed },
    { removedWorktree: { ...removed, exact: { root: 'w/x', start } } }
  ].map((fields, index) => ({ id: `t${index}`, projectId: 'p', title: 't', agent: 'claude', items: [], ...fields }))
  disk.isFull = false
  disk.state = { version: 7, workspace: { projects: [{ id: 'p', name: 'p', path: '/repo' }], threads } }
  await hydrate()
  const read = useWorkspace.getState().threads
  expect(read.map(({ worktree: made, removedWorktree }) => made ?? removedWorktree)).toEqual([
    { ...worktree, start, unused: true },
    worktree,
    worktree,
    { ...removed, exact },
    removed,
    removed
  ])
})

it('sets aside a state that is broken for good', async () => {
  disk.state = 'expected value at line 1'
  await hydrate()
  expect(disk.calls).toEqual(['moveAside'])
})

describe('the first-run setup', () => {
  const hidden = {
    isDone: true,
    isLeft: false,
    step: 'look',
    projectId: null,
    pickedIds: [],
    languages: null,
    installing: []
  }

  beforeEach(() => {
    vi.useFakeTimers()
    disk.isFull = false
    disk.wasKept = false
    disk.state = null
    useSetup.setState({ isDone: true, step: 'look', projectId: null, languages: null })
  })

  afterEach(() => vi.useRealTimers())

  it('starts on a new install', async () => {
    await hydrate()
    expect(setupSnapshot()).toEqual({ ...hidden, isDone: false })
  })

  it('never greets somebody who used the app before', async () => {
    const used: Array<[string, unknown, boolean | null]> = [
      ['a state from before the setup', { version: 8, workspace: {} }, false],
      ['a much older state', { version: 1 }, false],
      ['a state of a newer version', { version: 99 }, false],
      ['a damaged state', 'nonsense', false],
      ['a damaged entry', { version: 8, setup: 'nonsense' }, false],
      ['an entry without an answer', { version: 8, setup: { step: 'agents' } }, false],
      ['a state that cannot be read', new Error('Permission denied'), false],
      ['no state, but one that was set aside', null, true],
      ['no state, and no answer about older ones', null, null]
    ]
    for (const [name, state, wasKept] of used) {
      disk.state = state
      disk.wasKept = wasKept
      await hydrate()
      expect([name, useSetup.getState().isDone]).toEqual([name, true])
    }
  })

  it('is left to the main window', async () => {
    await hydrate({ readOnly: true })
    expect(useSetup.getState().isDone).toBe(true)
  })

  it('goes on where it stopped', async () => {
    const setup = {
      isDone: false,
      isLeft: true,
      step: 'project',
      projectId: 'p',
      pickedIds: ['p'],
      languages: ['rust'],
      installing: ['go']
    }
    disk.state = { version: 8, setup }
    await hydrate()
    expect(setupSnapshot()).toEqual(setup)
    disk.state = { version: 8, setup: { isDone: false, step: 'a later screen', projectId: 7, languages: 'rust' } }
    await hydrate()
    expect(setupSnapshot()).toEqual({ ...hidden, isDone: false })
  })
})
