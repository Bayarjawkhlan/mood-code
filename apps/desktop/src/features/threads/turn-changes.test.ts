import '@/lib/test-page'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { requestFrom } from '@/features/bots/caps'
import { useProviders } from '@/features/models/store'
import { aThread } from '@/features/orchestration/fixtures'
import { handleChangesCommand } from '@/features/remote/changes'
import { handleThreadAction } from '@/features/remote/thread-actions'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, UserItem } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { ProviderKindInfo, SessionEvent, SnapshotPoint } from '@/lib/ipc'
import { RECORDING_WAIT_MS } from './constants'
import { closeSession, deleteThread, forkThread, promptHistory, rewindToPrompt, sendPrompt } from './utils'

const app = vi.hoisted(() => ({
  steps: [] as Array<string>,
  onEvent: null as ((event: SessionEvent) => void) | null,
  end: Promise.resolve(),
  totals: { files: 2, added: 5, removed: 1 },
  trees: 0,
  areTreesGone: false
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    sessionOpen: (_open: object, onEvent: (event: SessionEvent) => void) => {
      app.onEvent = onEvent
      return { providerSessionId: 'agent-session', running: false, pendingStart: null }
    },
    sessionSend: (_id: string, _messageId: string, text: string) => app.steps.push(`send ${text}`),
    sessionFork: () => ({ providerSessionId: 'fork', running: false, pendingStart: null }),
    sessionRewind: () => ({ providerSessionId: 'agent-session', running: false, pendingStart: null }),
    snapshotTake: (_root: string, _id: string, turn: number) => {
      app.steps.push(`start ${turn}`)
      return { skipped: [] }
    },
    snapshotTakeEnd: async (_root: string, _id: string, turn: number) => {
      await app.end
      app.steps.push(`end ${turn}`)
      return app.totals
    },
    snapshotsPrune: () => app.steps.push('prune'),
    snapshotDiff: (_root: string, _id: string, _from: SnapshotPoint, to: SnapshotPoint) => {
      app.trees += 1
      app.steps.push(`list ${to.type}`)
      return { fromTree: 'aa', toTree: `b${app.trees}`, files: [], total: 0, added: 0, removed: 0, tooLarge: 0 }
    },
    snapshotPatch: (_root: string, _id: string, _from: SnapshotPoint, to: SnapshotPoint) => {
      app.steps.push(`patch ${to.type === 'tree' ? to.id : to.type}`)
      if (to.type === 'tree' && app.areTreesGone) throw new Error('The snapshot of this turn no longer exists.')
      return { patch: '', binary: false, truncated: false }
    }
  }
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...args: Array<never>) =>
          Promise.resolve().then(() => known[name]?.(...args) ?? null)
    }
  )
  return { ...actual, ipc }
})

vi.mock('@/features/notifications/utils', () => ({ notify: () => Promise.resolve(false) }))

const threads = () => useWorkspace.getState().threads
const prompts = (id = 't') =>
  threads()
    .find((thread) => thread.id === id)
    ?.items.filter((item): item is UserItem => item.kind === 'user') ?? []

const finish = () => app.onEvent?.({ type: 'turnDone', ok: true, stopped: false, costUsd: null, durationMs: null })

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

const ask = (text: string) => sendPrompt('t', { text, images: [], by: 'owner' })

beforeEach(async () => {
  await closeSession('t')
  app.steps.length = 0
  app.end = Promise.resolve()
  app.totals = { files: 2, added: 5, removed: 1 }
  app.trees = 0
  app.areTreesGone = false
  useWorkspace.setState({
    projects: [{ id: 'p', name: 'Project', path: '/repo' } as unknown as Project],
    threads: [aThread('t', { projectId: 'p' as Project['id'], scratchPath: null })]
  })
})

describe('what a turn changed', () => {
  it('is measured before a queued prompt starts the next turn', async () => {
    let release: () => void = () => undefined
    app.end = new Promise((resolve) => (release = resolve))
    ask('one')
    await vi.waitFor(() => expect(app.steps).toContain('send one'))
    ask('two')
    finish()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(app.steps).toEqual(['start 0', 'send one'])
    release()
    await vi.waitFor(() => expect(app.steps).toContain('send two'))
    expect(app.steps).toEqual(['start 0', 'send one', 'end 0', 'start 1', 'send two'])
    expect(prompts()[0]?.changes).toEqual({ files: 2, added: 5, removed: 1 })
    finish()
    await vi.waitFor(() => expect(prompts()[1]?.changes).toBeDefined())
  })

  it('stays with the thread whose snapshots it came from', async () => {
    ask('one')
    await vi.waitFor(() => expect(app.steps).toContain('send one'))
    finish()
    await vi.waitFor(() => expect(prompts()[0]?.changes).toBeDefined())
    const forkId = await forkThread('t', null)
    expect(prompts(forkId ?? '')[0]).toMatchObject({ text: 'one', fileSnapshot: { kind: 'none' } })
    expect(prompts(forkId ?? '')[0]?.changes).toBeUndefined()
  })

  it('is not measured again when a background subagent ends the turn once more', async () => {
    ask('one')
    await vi.waitFor(() => expect(app.steps).toContain('send one'))
    finish()
    await vi.waitFor(() => expect(prompts()[0]?.changes).toBeDefined())
    app.totals = { files: 9, added: 9, removed: 9 }
    finish()
    await settle()
    expect(app.steps.filter((step) => step === 'end 0')).toHaveLength(1)
    expect(prompts()[0]?.changes).toEqual({ files: 2, added: 5, removed: 1 })
  })

  it('lets the next prompt go on after the limit and drops what comes later', async () => {
    let release: () => void = () => undefined
    app.end = new Promise((resolve) => (release = resolve))
    ask('one')
    await vi.waitFor(() => expect(app.steps).toContain('send one'))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      finish()
      ask('two')
      await vi.advanceTimersByTimeAsync(RECORDING_WAIT_MS - 1)
      expect(app.steps).not.toContain('start 1')
      await vi.advanceTimersByTimeAsync(1)
    } finally {
      vi.useRealTimers()
    }
    await vi.waitFor(() => expect(app.steps).toContain('send two'))
    release()
    await vi.waitFor(() => expect(app.steps).toContain('end 0'))
    await settle()
    expect(prompts()[0]?.changes).toBeUndefined()
  })

  it('is recorded before the snapshots of a deleted thread are pruned', async () => {
    let release: () => void = () => undefined
    app.end = new Promise((resolve) => (release = resolve))
    ask('one')
    await vi.waitFor(() => expect(app.steps).toContain('send one'))
    finish()
    deleteThread('t')
    await settle()
    expect(app.steps).not.toContain('prune')
    release()
    await vi.waitFor(() => expect(app.steps).toContain('prune'))
    expect(app.steps.slice(-2)).toEqual(['end 0', 'prune'])
  })
})

describe('the changes a phone opens', () => {
  const turn = { type: 'turn', turn: 0 } as const
  const list = () => handleChangesCommand({ type: 'getChanges', threadId: 't', scope: turn })
  const patch = () => handleChangesCommand({ type: 'getChangePatch', threadId: 't', scope: turn, path: 'a.ts' })

  it('has patches from the same trees as its list', async () => {
    ask('one')
    await vi.waitFor(() => expect(app.steps).toContain('send one'))
    app.steps.length = 0
    await patch()
    await list()
    await patch()
    await patch()
    await list()
    await patch()
    expect(app.steps).toEqual(['patch now', 'list now', 'patch b1', 'patch b1', 'list now', 'patch b2'])
    app.steps.length = 0
    app.areTreesGone = true
    expect(await patch()).toMatchObject({ status: 'ok' })
    expect(app.steps).toEqual(['patch b2', 'patch now'])
  })

  it('is measured again when the card shows other numbers', async () => {
    ask('one')
    await vi.waitFor(() => expect(app.steps).toContain('send one'))
    finish()
    await vi.waitFor(() => expect(prompts()[0]?.changes).toBeDefined())
    app.steps.length = 0
    await list()
    await list()
    expect(app.steps).toEqual(['list end'])
    useWorkspace.getState().changeThread('t', (thread) => ({
      ...thread,
      items: thread.items.map((item) =>
        item.kind === 'user' ? { ...item, changes: { files: 3, added: 3, removed: 3 } } : item
      )
    }))
    await list()
    expect(app.steps).toEqual(['list end', 'list end'])
  })
})

describe('background work that a restart ended', () => {
  it('is said in the chat', async () => {
    ask('one')
    await vi.waitFor(() => expect(app.steps).toContain('send one'))
    app.onEvent?.({ type: 'backgroundEnded', count: 2 })
    const last = threads()
      .find((thread) => thread.id === 't')
      ?.items.at(-1)
    expect(last).toMatchObject({ kind: 'notice', tone: 'info', text: expect.stringContaining('2 background tasks') })
  })
})

describe('a rewind from a phone', () => {
  it('is refused while a turn runs and gives the prompt back afterwards', async () => {
    ask('one')
    await vi.waitFor(() => expect(app.steps).toContain('send one'))
    const itemId = prompts()[0]?.id ?? ''
    const command = { type: 'rewindThread', threadId: 't', itemId, restoreFiles: true } as const
    expect(await handleThreadAction(command)).toMatchObject({ status: 'error', error: { code: 'invalidState' } })
    finish()
    await vi.waitFor(() => expect(prompts()[0]?.changes).toBeDefined())
    const unknown = await handleThreadAction({ ...command, itemId: 'gone' })
    expect(unknown).toMatchObject({ status: 'error', error: { code: 'notFound' } })
    expect(prompts()).toHaveLength(1)
  })

  it('gives back only what the owner asked for, on the desktop too', async () => {
    useProviders.setState({
      kinds: [{ kind: 'claude', capabilities: { rewind: true, fork: true } }] as unknown as Array<ProviderKindInfo>
    })
    const run = async (prompt: Parameters<typeof sendPrompt>[1]) => {
      const count = prompts().length
      app.steps.length = 0
      sendPrompt('t', prompt)
      await vi.waitFor(() => expect(app.steps).toContain(`send ${prompt.text}`))
      finish()
      await vi.waitFor(() => expect(prompts().at(-1)?.changes).toBeDefined())
      expect(prompts()).toHaveLength(count + 1)
      return prompts().at(-1)?.id ?? ''
    }
    const request = requestFrom('github', 'ana-k', 'supervised')
    const rewind = (itemId: string) =>
      handleThreadAction({ type: 'rewindThread', threadId: 't', itemId, restoreFiles: false })

    const mine = await run({ text: 'mine', images: [], by: 'owner' })
    const hers = await run({ text: 'hers', images: [], request })
    expect(promptHistory(undefined, prompts())).toEqual(['mine'])
    expect(await rewind(hers)).toMatchObject({ status: 'ok', result: { prompt: null, filesRestored: false } })
    expect(prompts().map(({ text }) => text)).toEqual(['mine'])
    const again = await run({ text: 'hers', images: [], request })
    expect(await rewindToPrompt('t', again, false)).toBeNull()
    expect(prompts()).toHaveLength(1)
    expect(await rewind(mine)).toMatchObject({ status: 'ok', result: { prompt: { text: 'mine' } } })
    expect(prompts()).toEqual([])
  })

  it('leaves whose prompt it is on a fork, which hands no text back', async () => {
    const request = requestFrom('github', 'ana-k', 'supervised')
    useWorkspace.getState().updateThread('t', {
      externalId: 'agent-session',
      items: [
        { id: 'hers', kind: 'user', text: 'hers', images: [], messageId: 'm1', fileSnapshot: { kind: 'none' }, request }
      ]
    })
    const forkId = await forkThread('t', 'hers')
    expect(prompts(forkId ?? '')).toMatchObject([{ text: 'hers', request }])
    expect(threads().find((thread) => thread.id === forkId)?.queue).toEqual([])
  })
})
