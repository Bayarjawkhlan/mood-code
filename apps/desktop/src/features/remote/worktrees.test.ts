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
  removed: [] as Array<{ path: string; branch: string | null; force: boolean; shown: string | null }>,
  merged: [] as Array<boolean>,
  mergedTips: null as unknown,
  mergeFails: null as string | null,
  removeFails: null as string | null,
  // The worktree's content, as the fingerprint of the real one stands for it.
  files: 'new/a' as string | null,
  onRemove: () => {}
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    worktreeList: () => app.entries,
    worktreeState: () => app.state,
    jobFingerprint: () => {
      if (app.files === null) throw new Error('Git could not read it')
      return app.files
    },
    worktreeRemove: (...args: Array<never>) => {
      const [, path, branch, , force, shown] = args as unknown as [string, string, string | null, null, boolean, string]
      app.onRemove()
      if (app.removeFails !== null) throw new Error(app.removeFails)
      if (shown !== app.files) throw new Error('The worktree changed since you looked, so nothing was deleted.')
      app.removed.push({ path, branch, force, shown })
      return { branchDeleted: branch !== null }
    },
    worktreeMerge: (...args: Array<never>) => {
      const [, , , base, squash, , shown] = args as unknown as [
        string,
        string,
        string,
        string,
        boolean,
        string,
        unknown
      ]
      if (app.mergeFails !== null) throw new Error(app.mergeFails)
      app.merged.push(squash)
      app.mergedTips = shown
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

const TIPS = { branch: 'b1', base: 'm1' }

const setState = (patch: Partial<WorktreeState> = {}) => {
  app.state = {
    exists: true,
    uncommitted: 0,
    unmerged: 0,
    ignored: { count: 0, complete: true },
    head: 'mood/csv',
    loose: { count: 0, named: [] },
    tips: TIPS,
    ...patch
  }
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
  Object.assign(app, {
    entries: [entry()],
    removed: [],
    merged: [],
    removeFails: null,
    mergeFails: null,
    files: 'new/a'
  })
  app.onRemove = () => {}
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
    expect(app.removed).toEqual([{ path: PATH, branch: 'mood/csv', force: true, shown: 'new/a' }])
    expect(threadNow(worktree.threadId)?.worktree).toBeUndefined()
  })

  it('deletes nothing when as many other files are there now', async () => {
    const worktree: WorktreeRef = { type: 'thread', threadId: aThread() }
    setState({ uncommitted: 1 })
    const look = await lookOf(worktree)
    app.files = 'new/a new/b'
    const refused = await remove(worktree, look.id)
    expect(refused).toMatchObject({ done: false, look: { uncommitted: 1 } })
    // And when they come right before Rust deletes.
    app.onRemove = () => void (app.files = 'new/a new/b new/c')
    const late = await remove(worktree, refused.look?.id ?? '')
    expect(late).toMatchObject({ done: false, look: { uncommitted: 1 } })
    expect(app.removed).toEqual([])
    app.onRemove = () => {}
    expect((await remove(worktree, late.look?.id ?? '')).done).toBe(true)
  })

  it('is refused while its content cannot be read', async () => {
    const worktree: WorktreeRef = { type: 'thread', threadId: aThread() }
    const look = await lookOf(worktree)
    app.files = null
    expect(codeOf(await handleWorktreeCommand({ type: 'removeWorktree', worktree, lookId: look.id }))).toBe(
      'invalidState'
    )
    expect(app.removed).toEqual([])
  })

  it('names commits that are on no branch and asks once more', async () => {
    setState({ head: null, loose: { count: 2, named: [{ commit: 'c2', summary: 'Second' }] } })
    const look = await lookOf({ type: 'thread', threadId: aThread() })
    expect(look).toMatchObject({ losesWork: true, loose: { count: 2 } })
    expect(look.lines.join(' ')).toContain('2 commits are on no branch and are lost: Second, …')
    expect(look.confirm).toContain('lose 2 commits')
    useWorkspace.setState({ threads: [] })
    app.entries = [entry({ branch: null })]
    const listed: WorktreeRef = { type: 'listed', projectId: 'p1', worktreeId: (await list()).worktrees[0]?.id ?? '' }
    expect((await lookOf(listed)).lines.join(' ')).toContain('2 commits are on no branch')
  })

  it('says when another branch is checked out', async () => {
    setState({ head: 'other', unmerged: 1 })
    const look = await lookOf({ type: 'thread', threadId: aThread() })
    expect(look.lines.join(' ')).toContain('other is checked out in it instead of mood/csv')
    expect(look.confirm).toContain('not on its branch mood/csv')
  })

  it('counts a base that cannot be read as work, and shows no number for it', async () => {
    setState({ unmerged: null })
    const look = await lookOf({ type: 'thread', threadId: aThread() })
    expect(look).toMatchObject({ losesWork: true, unmerged: 0, unmergedUnknown: true })
    expect(look.lines.join(' ')).toContain('Git could not tell')
    useWorkspace.setState({ threads: [] })
    app.entries = [entry({ unpushed: 0xffffffff })]
    const listed: WorktreeRef = { type: 'listed', projectId: 'p1', worktreeId: (await list()).worktrees[0]?.id ?? '' }
    const unread = await lookOf(listed)
    expect(unread).toMatchObject({ losesWork: true, unmerged: 0, unmergedUnknown: true })
    expect(JSON.stringify(unread)).not.toContain('4294967295')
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
    expect(app.removed).toEqual([{ path: PATH, branch: 'mood/csv', force: false, shown: 'new/a' }])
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

  it('takes one yes once, and stops when a commit came to either branch', async () => {
    const threadId = aThread()
    const lookNow = async () =>
      okOf(await handleWorktreeCommand({ type: 'previewWorktreeMerge', threadId }), 'previewWorktreeMerge').look
    for (const tips of [
      { ...TIPS, branch: 'b2' },
      { ...TIPS, base: 'm2' }
    ]) {
      setState()
      const look = await lookNow()
      setState({ tips })
      expect(okOf(await mergeOf(threadId, look.id), 'mergeWorktree').done).toBe(false)
    }
    expect(app.merged).toEqual([])
    setState()
    const { id } = await lookNow()
    app.removeFails = 'busy'
    const [first, second] = await Promise.all([mergeOf(threadId, id), mergeOf(threadId, id)])
    expect([okOf(first, 'mergeWorktree').done, okOf(second, 'mergeWorktree').done].toSorted()).toEqual([false, true])
    expect(app.merged).toHaveLength(1)
    expect(app.mergedTips).toEqual(TIPS)
  })

  it('deletes neither the worktree nor the branch when the merge stops', async () => {
    const threadId = aThread()
    const lookNow = async () =>
      okOf(await handleWorktreeCommand({ type: 'previewWorktreeMerge', threadId }), 'previewWorktreeMerge').look
    app.mergeFails = 'pre-commit failed'
    expect(await mergeOf(threadId, (await lookNow()).id, true)).toMatchObject({
      error: { code: 'invalidState', message: 'pre-commit failed' }
    })
    expect(app.removed).toEqual([])
    expect(threadNow(threadId)?.worktree).toBeDefined()
    app.mergeFails = null
    const done = okOf(await mergeOf(threadId, (await lookNow()).id, true), 'mergeWorktree')
    expect(done).toMatchObject({ done: true, removed: true, branchDeleted: true })
  })

  it('does not take a worktree along that is not on its branch', async () => {
    const threadId = aThread()
    setState({ head: null, loose: { count: 1, named: [{ commit: 'c1', summary: 'Only here' }] } })
    const { look } = okOf(
      await handleWorktreeCommand({ type: 'previewWorktreeMerge', threadId }),
      'previewWorktreeMerge'
    )
    expect(look.removeBlocked).toBeDefined()
    expect(codeOf(await mergeOf(threadId, look.id))).toBe('invalidState')
    expect(app.merged).toEqual([])
    const alone = await handleWorktreeCommand({
      type: 'mergeWorktree',
      threadId,
      lookId: look.id,
      squash: true,
      removeWorktree: false,
      deleteBranch: false
    })
    expect(okOf(alone, 'mergeWorktree')).toMatchObject({ done: true, removed: false })
  })

  it('goes into the thread above only where the desktop offers it', async () => {
    const above = aThread()
    const parent = { threadId: above, depth: 1, workspace: 'own', unmerged: 1 } as Thread['parent']
    const merge = (threadId: string) => handleWorktreeCommand({ type: 'mergeIntoParent', threadId })
    expect(codeOf(await merge(above))).toBe('invalidState')
    const worker = aThread({ parent, bot: { botId: 'bot-1', role: 'worker' } as Thread['bot'] })
    const refused = await merge(worker)
    expect(refused).toMatchObject({ error: { code: 'invalidState', message: expect.stringContaining('sub-thread') } })
  })

  it('keeps the branch unless it is to go too', async () => {
    const threadId = aThread()
    const { look } = okOf(
      await handleWorktreeCommand({ type: 'previewWorktreeMerge', threadId }),
      'previewWorktreeMerge'
    )
    okOf(await mergeOf(threadId, look.id), 'mergeWorktree')
    expect(app.removed).toEqual([{ path: PATH, branch: null, force: false, shown: 'new/a' }])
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
