import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Command, Outcome } from '@mood-code/protocol'
import '@/lib/test-page'
import { useProviders } from '@/features/models/store'
import { aThread } from '@/features/orchestration/fixtures'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { ProviderKindInfo, RemoteBridgeMessage } from '@/lib/ipc'
import { watchRemote } from './utils'

const app = vi.hoisted(() => ({
  onMessage: null as ((message: RemoteBridgeMessage) => void) | null,
  replies: new Map<number, (outcome: Outcome) => void>(),
  relayed: [] as Array<Command>,
  steps: [] as Array<string>
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    remoteAttach: (onMessage: (message: RemoteBridgeMessage) => void) => {
      app.onMessage = onMessage
    },
    remoteReply: (dispatchId: number, outcome: Outcome) => app.replies.get(dispatchId)?.(outcome),
    onRemoteChanged: () => () => undefined,
    environmentRequest: (_id: string, command: Command) => {
      app.relayed.push(command)
      return { status: 'error', error: { code: 'invalidState', message: 'old', retryable: false } }
    },
    sessionOpen: () => ({ providerSessionId: 'x', running: false, pendingStart: null }),
    sessionSend: (_id: string, _messageId: string, text: string) => app.steps.push(`send ${text}`),
    sessionSideQuestion: (_id: string, question: string) => {
      app.steps.push(`aside ${question}`)
      return 'yes'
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

let dispatched = 0
const send = (command: Command) =>
  new Promise<Outcome>((resolve) => {
    dispatched += 1
    app.replies.set(dispatched, resolve)
    app.onMessage?.({ type: 'command', dispatchId: dispatched, deviceId: 'phone', command })
  })

beforeEach(async () => {
  app.relayed.length = 0
  app.steps.length = 0
  useWorkspace.setState({
    projects: [
      { id: 'p', name: 'Here', path: '/repo' },
      { id: 'env~p', name: 'There', path: '/repo', environmentId: 'env' }
    ] as unknown as Array<Project>,
    threads: [
      aThread('t', { projectId: 'p' as Project['id'], scratchPath: null }),
      aThread('env~t', { projectId: 'env~p' as Project['id'], environmentId: 'env', scratchPath: null })
    ]
  })
  useProviders.setState({
    kinds: [{ kind: 'claude', capabilities: { sideQuestion: true } }] as unknown as Array<ProviderKindInfo>,
    loadCatalog: () => Promise.resolve()
  })
  watchRemote()
  await vi.waitFor(() => expect(app.onMessage).not.toBeNull())
})

describe('a prompt for a thread on an environment', () => {
  it('is refused here when it changes the model or the access level', async () => {
    for (const text of ['/model opus', ' \u200b/permissions', '/YOLO']) {
      for (const command of [
        { type: 'sendPrompt', threadId: 'env~t', text },
        { type: 'startThread', projectId: 'env~p', text },
        { type: 'editQueued', threadId: 'env~t', queuedId: 'q', text }
      ] satisfies Array<Command>) {
        expect(await send(command), text).toMatchObject({ status: 'error', error: { code: 'badRequest' } })
      }
    }
    expect(app.relayed).toEqual([])
  })

  it('is passed on otherwise', async () => {
    await send({ type: 'sendPrompt', threadId: 'env~t', text: ' /review src' })
    expect(app.relayed).toEqual([{ type: 'sendPrompt', threadId: 't', text: '/review src' }])
  })
})

describe('a side question with a space before it', () => {
  it('is asked beside the running turn instead of waiting for it', async () => {
    await send({ type: 'sendPrompt', threadId: 't', text: 'work' })
    await vi.waitFor(() => expect(app.steps).toContain('send work'))
    const outcome = await send({ type: 'sendPrompt', threadId: 't', text: ' /btw is it done?' })
    expect(outcome).toMatchObject({ status: 'ok', result: { disposition: 'sent' } })
    await vi.waitFor(() => expect(app.steps).toContain('aside is it done?'))
    expect(useWorkspace.getState().threads.find((thread) => thread.id === 't')?.queue).toEqual([])
  })
})
