import '@/lib/test-page'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { aThread } from '@/features/orchestration/fixtures'
import { handleThreadAction } from '@/features/remote/thread-actions'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, UserItem } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { SessionEvent } from '@/lib/ipc'
import { closeSession, forkThread, sendPrompt } from './utils'

const app = vi.hoisted(() => ({
  steps: [] as Array<string>,
  onEvent: null as ((event: SessionEvent) => void) | null,
  end: Promise.resolve()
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
      return { files: 2, added: 5, removed: 1 }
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

const ask = (text: string) => sendPrompt('t', { text, images: [], by: 'owner' })

beforeEach(async () => {
  await closeSession('t')
  app.steps.length = 0
  app.end = Promise.resolve()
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
})
