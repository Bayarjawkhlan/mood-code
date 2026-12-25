import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandType, Outcome, ResultFor, WorktreeRef } from '@mood-code/protocol'
import '@/lib/test-page'
import { isWorktreePinned } from '@/features/sidebar/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId, Thread } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { WorktreeEntry, WorktreeState } from '@/lib/ipc'
import { toThreadWorktree } from './worktree-views'
import { handleWorktreeCommand } from './worktrees'

const app = vi.hoisted(() => ({
  state: null as unknown,
  entries: [] as Array<unknown>,
  removed: [] as Array<{ path: string; branch: string | null; force: boolean }>,
  merged: [] as Array<boolean>,
  removeFails: null as string | null
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    worktreeList: () => app.entries,
    worktreeState: () => app.state,
    worktreeRemove: (_root: string, path: string, branch: string | null, _base: string | null, force: boolean) => {
      if (app.removeFails !== null) throw new Error(app.removeFails)
      app.removed.push({ path, branch, force })
      return { branchDeleted: branch !== null }
    },
    worktreeMerge: (_root: string, _path: string, _branch: string, base: string, squash: boolean) => {
      app.merged.push(squash)
      return { base, commit: 'abc1234' }
    }
  }
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        async (...args: Array<never>) =>
          (await known[name]?.(...args)) ?? null
    }
  )
  return { ...actual, ipc }
})

const project: Project = {
  id: 'p1' as ProjectId,
  name: 'App',
  path: '/Users/me/app',
  image: null,
  imageCheckedAt: null,
  pinned: false,
  lastUsedAt: null
}

const PATH = '/Users/me/.mood-code/worktrees/p1/csv'

const entry = (patch: Partial<WorktreeEntry> = {}): WorktreeEntry => ({
  path: PATH,
  branch: 'mood/csv',
  missing: false,
  merged: false,
  uncommitted: 0,
  unpushed: 0,
  ignored: { count: 0, complete: true },
  size: null,
  ...patch
})

const setState = (patch: Partial<WorktreeState> = {}) => {
  app.state = { exists: true, uncommitted: 0, unmerged: 0, ignored: { count: 0, complete: true }, ...patch }
}

const okOf = <T extends CommandType>(outcome: Outcome, type: T): ResultFor<T> => {
  if (outcome.status !== 'ok' || outcome.result.type !== type) throw new Error(JSON.stringify(outcome))
  return outcome.result as ResultFor<T>
}

const codeOf = (outcome: Outcome) => (outcome.status === 'error' ? outcome.error.code : 'ok')

const aThread = (patch: Partial<Thread> = {}) => {
  const { id } = useWorkspace.getState().createThread(project.id, 'claude', null)
  const worktree = { base: 'main', branch: 'mood/csv', path: `${PATH}/`, root: PATH }
  useWorkspace.getState().updateThread(id, { title: 'CSV', settledAt: 1, worktree, ...patch })
  return id
}

const threadNow = (id: string) => useWorkspace.getState().threads.find((thread) => thread.id === id)

const list = async () => okOf(await handleWorktreeCommand({ type: 'listWorktrees' }), 'listWorktrees')

const lookOf = async (worktree: WorktreeRef) =>
  okOf(await handleWorktreeCommand({ type: 'previewWorktreeRemoval', worktree }), 'previewWorktreeRemoval').look

const remove = async (worktree: WorktreeRef, lookId: string) =>
  okOf(await handleWorktreeCommand({ type: 'removeWorktree', worktree, lookId }), 'removeWorktree')

beforeEach(() => {
  Object.assign(app, { entries: [entry()], removed: [], merged: [], removeFails: null })
  setState()
  useWorkspace.setState({ projects: [project], threads: [] })
})

describe('the worktrees of a phone', () => {
  it('say what is in them, in the words of the desktop', async () => {
    app.entries = [entry({ uncommitted: 2, unpushed: 0xffffffff })]
    const id = aThread({ settledAt: null })
    const { worktrees } = await list()
    expect(worktrees).toMatchObject([
      { projectId: 'p1', base: 'main', unreadable: true, unpushed: 0, kept: false, mergeThreadId: id }
    ])
    expect(worktrees[0]?.blocked).not.toBeNull()
    expect(worktrees[0]?.threads).toEqual([{ threadId: id, title: 'CSV', settled: false, running: false }])
  })

  it('leave out one that nothing was done in, and name those that can come back', async () => {
    const id = aThread()
    useWorkspace.getState().updateThread(id, {
      worktree: { base: 'main', branch: 'mood/csv', path: PATH, root: PATH, unused: true }
    })
    const other = aThread({ worktree: undefined, removedWorktree: { base: 'main', branch: 'mood/old' } })
    const { worktrees, removed } = await list()
    expect(worktrees).toEqual([])
    expect(removed).toMatchObject([{ branch: 'mood/old', threads: [{ threadId: other }] }])
  })

  it('are kept with the pin of the desktop', async () => {
    aThread()
    const { worktrees } = await list()
    const worktree: WorktreeRef = { type: 'listed', projectId: 'p1', worktreeId: worktrees[0]?.id ?? '' }
    okOf(await handleWorktreeCommand({ type: 'keepWorktree', worktree, keep: true }), 'keepWorktree')
    expect(isWorktreePinned(PATH)).toBe(true)
    expect((await list()).worktrees[0]?.kept).toBe(true)
    okOf(await handleWorktreeCommand({ type: 'keepWorktree', worktree, keep: false }), 'keepWorktree')
    expect(isWorktreePinned(PATH)).toBe(false)
  })
})

describe('removing a worktree', () => {
  it('is refused from the list while a thread in it is not settled', async () => {
    const id = aThread({ settledAt: null })
    const worktreeId = (await list()).worktrees[0]?.id ?? ''
    const worktree: WorktreeRef = { type: 'listed', projectId: 'p1', worktreeId }
    expect(codeOf(await handleWorktreeCommand({ type: 'previewWorktreeRemoval', worktree }))).toBe('invalidState')
    useWorkspace.getState().updateThread(id, { settledAt: 1 })
    expect((await lookOf(worktree)).lines).toHaveLength(3)
  })

  it('names what is lost and asks again when that changed', async () => {
    const worktree: WorktreeRef = { type: 'thread', threadId: aThread() }
    const look = await lookOf(worktree)
    expect(look).toMatchObject({ losesWork: false, confirm: null })
    setState({ uncommitted: 3, unmerged: 1 })
    const refused = await remove(worktree, look.id)
    expect(refused).toMatchObject({ done: false, look: { losesWork: true, uncommitted: 3, unmerged: 1 } })
    expect(refused.look?.confirm).not.toBeNull()
    expect(app.removed).toEqual([])
    const done = await remove(worktree, refused.look?.id ?? '')
    expect(done).toMatchObject({ done: true, branchDeleted: true })
    expect(app.removed).toEqual([{ path: PATH, branch: 'mood/csv', force: true }])
    expect(threadNow(worktree.threadId)?.worktree).toBeUndefined()
  })

  it('uses no force for commits, and a look counts for its own worktree only', async () => {
    const first: WorktreeRef = { type: 'thread', threadId: aThread() }
    const { worktrees } = await list()
    const listed: WorktreeRef = { type: 'listed', projectId: 'p1', worktreeId: worktrees[0]?.id ?? '' }
    setState({ unmerged: 2 })
    const look = await lookOf(first)
    expect(look.losesWork).toBe(true)
    expect((await remove(listed, look.id)).done).toBe(false)
    expect((await remove(first, look.id)).done).toBe(true)
    expect(app.removed).toEqual([{ path: PATH, branch: 'mood/csv', force: false }])
  })

  it('counts ignored files that could not all be read as work', async () => {
    setState({ ignored: { count: 0, complete: false } })
    expect(await lookOf({ type: 'thread', threadId: aThread() })).toMatchObject({ losesWork: true })
  })

  it('is refused while an agent works in it or a thread is open, and when Git cannot read it', async () => {
    const threadId = aThread({ turnStartedAt: 1 })
    const ask = (worktree: WorktreeRef) => handleWorktreeCommand({ type: 'previewWorktreeRemoval', worktree })
    expect(codeOf(await ask({ type: 'thread', threadId }))).toBe('invalidState')
    useWorkspace.getState().updateThread(threadId, { turnStartedAt: null, settledAt: null })
    const { worktrees } = await list()
    const listed: WorktreeRef = { type: 'listed', projectId: 'p1', worktreeId: worktrees[0]?.id ?? '' }
    expect(codeOf(await ask(listed))).toBe('invalidState')
    app.state = null
    expect(codeOf(await ask({ type: 'thread', threadId }))).toBe('invalidState')
    expect(codeOf(await ask({ ...listed, worktreeId: 'other' }))).toBe('notFound')
  })

  it('takes one that no thread uses, and warns about commits that are nowhere else', async () => {
    app.entries = [entry({ unpushed: 4 })]
    setState({ unmerged: null })
    const { worktrees } = await list()
    const listed: WorktreeRef = { type: 'listed', projectId: 'p1', worktreeId: worktrees[0]?.id ?? '' }
    const look = await lookOf(listed)
    expect(look).toMatchObject({ losesWork: true, unmerged: 4 })
    expect((await remove(listed, look.id)).done).toBe(true)
  })
})

describe('merging a worktree', () => {
  const mergeOf = async (threadId: string, lookId: string, deleteBranch = false) =>
    handleWorktreeCommand({ type: 'mergeWorktree', threadId, lookId, squash: true, removeWorktree: true, deleteBranch })

  it('goes ahead only as it was shown, and says when the worktree stayed', async () => {
    setState({ unmerged: 2 })
    const threadId = aThread()
    const { look } = okOf(
      await handleWorktreeCommand({ type: 'previewWorktreeMerge', threadId }),
      'previewWorktreeMerge'
    )
    expect(look).toMatchObject({ base: 'main', branch: 'mood/csv', commits: 2, squashTitle: 'CSV' })
    setState({ unmerged: 3 })
    const refused = okOf(await mergeOf(threadId, look.id), 'mergeWorktree')
    expect(refused).toMatchObject({ done: false, look: { commits: 3 } })
    expect(app.merged).toEqual([])
    app.removeFails = 'It has uncommitted changes.'
    const done = okOf(await mergeOf(threadId, refused.look?.id ?? ''), 'mergeWorktree')
    expect(done).toMatchObject({
      done: true,
      commit: 'abc1234',
      removed: false,
      problem: 'It has uncommitted changes.'
    })
  })

  it('keeps the branch unless it is to go too', async () => {
    const threadId = aThread()
    const { look } = okOf(
      await handleWorktreeCommand({ type: 'previewWorktreeMerge', threadId }),
      'previewWorktreeMerge'
    )
    okOf(await mergeOf(threadId, look.id), 'mergeWorktree')
    expect(app.removed).toEqual([{ path: PATH, branch: null, force: false }])
  })
})

describe('toThreadWorktree', () => {
  const at = (id: string) => {
    const { threads } = useWorkspace.getState()
    const thread = threadNow(id)
    return thread && toThreadWorktree(thread, threads).worktree
  }

  it('tells one that is planned, here, removed or not used', () => {
    const planned = { base: 'main', branch: 'b', path: null, root: null }
    expect(at(aThread({ worktree: planned }))?.state).toBe('planned')
    expect(at(aThread())?.state).toBe('here')
    expect(at(aThread({ worktree: undefined, removedWorktree: { base: 'main', branch: 'b' } }))?.state).toBe('removed')
    expect(at(aThread({ worktree: { ...planned, path: PATH, unused: true } }))).toBeUndefined()
  })

  it('offers the way into the parent only for a sub-thread with a worktree of its own', () => {
    const threadId = aThread()
    const parent = { threadId, depth: 1, workspace: 'own', unmerged: 4 } as Thread['parent']
    expect(at(aThread({ parent }))).toMatchObject({ intoParent: true, unmergedFiles: 4 })
    expect(at(threadId)?.intoParent).toBeUndefined()
  })
})
