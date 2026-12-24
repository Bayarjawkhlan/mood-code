import '@/lib/test-page'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useJobs } from '@/features/jobs/store'
import type { Job } from '@/features/jobs/types'
import { useProviders } from '@/features/models/store'
import { aPrompt, aReply, aSub, aThread } from '@/features/orchestration/fixtures'
import { DEFAULT_SETTINGS, useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { AgentKind, ProviderInstance, SessionEvent, TitleRequest } from '@/lib/ipc'
import { useTitleRequests } from './store'
import { firstAnswerOf, newTitleState, promptsForNewTitle, saysTooLittle, writeNewTitle } from './titles'
import { closeSession, deleteThread, sendPrompt } from './utils'

type Asked = { request: TitleRequest; answer: (title: string) => void; fail: () => void }

const app = vi.hoisted(() => ({
  asked: [] as Array<unknown>,
  toasts: 0,
  onEvent: null as ((event: unknown) => void) | null
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    sessionOpen: (_options: unknown, onEvent: (event: unknown) => void) => {
      app.onEvent = onEvent
      return { providerSessionId: 'agent-session', running: false, pendingStart: null }
    },
    scratchDir: () => '/scratch',
    snapshotTake: () => ({ skipped: [] }),
    threadTitle: (request: unknown) =>
      new Promise((resolve, reject) => {
        app.asked.push({ request, answer: resolve, fail: () => reject(new Error('usage limit')) })
      })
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

vi.mock('sonner', () => ({ toast: { error: () => (app.toasts += 1), info: () => (app.toasts += 1) } }))

const instance = (id: string, kind: AgentKind = 'claude') =>
  ({ id, kind, configDir: `/config/${id}`, enabled: true, displayName: id }) as unknown as ProviderInstance

const choice = (instanceId: string) => ({
  instanceId,
  model: null,
  effort: null,
  fast: false,
  ultracode: false,
  access: 'autoEdits' as const
})

const LONG = 'Add a dark mode switch to the settings page'

const asked = (index: number) => app.asked[index] as Asked

const find = (id = 't') => useWorkspace.getState().threads.find((thread) => thread.id === id)

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const load = (patch: Partial<Thread> = {}) =>
  useWorkspace.setState({
    projects: [],
    threads: [aThread('t', { title: 'New thread', choice: choice('mine'), ...patch })]
  })

const send = async (text: string) => {
  sendPrompt('t', { text, images: [], by: 'owner' })
  await flush()
  await flush()
}

const event = (value: SessionEvent) => app.onEvent?.(value)

const answerTurn = async (text: string, ok = true) => {
  await vi.waitFor(() => expect(app.onEvent).not.toBeNull())
  if (text) event({ type: 'text', text, parentToolUseId: null })
  event({ type: 'turnDone', ok, stopped: false, costUsd: null, durationMs: null })
  await flush()
}

beforeEach(async () => {
  await closeSession('t')
  useTitleRequests.setState({ byThread: {} })
  app.asked = []
  app.toasts = 0
  app.onEvent = null
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  useSettings.setState({ ...DEFAULT_SETTINGS })
  useJobs.setState({ jobs: [] })
  useProviders.setState({ instances: [instance('mine'), instance('other'), instance('gemini', 'gemini')] })
  load()
})

describe('a prompt that says too little', () => {
  it.each([
    'fix it',
    'look at this',
    '',
    'https://example.com/a/very/long/path?with=words',
    '@src/app.ts @"my notes/plan one.md"',
    'https://a.dev https://b.dev https://c.dev https://d.dev'
  ])('%j waits', (prompt) => expect(saysTooLittle(prompt)).toBe(true))

  it.each([LONG, 'Bitte den Login reparieren', 'explain @src/app.ts to me', 'ログインページのエラーを直してください'])(
    '%j is enough',
    (prompt) => expect(saysTooLittle(prompt)).toBe(false)
  )
})

describe('after the first prompt', () => {
  it('shows the first line, then the written title, once', async () => {
    await send(LONG)
    expect(find()?.title).toBe(LONG)
    expect(asked(0).request).toEqual({
      account: { provider: 'claude', configDir: '/config/mine', instanceId: 'mine' },
      model: null,
      prompts: [LONG],
      answer: null
    })
    asked(0).answer('Dark mode switch')
    await flush()
    expect(find()?.title).toBe('Dark mode switch')
    await answerTurn('Done.')
    await send('And make it remember the choice')
    expect(app.asked).toHaveLength(1)
    expect(find()?.title).toBe('Dark mode switch')
  })

  it('waits for the first answer when the prompt says too little', async () => {
    await send('fix it')
    expect(app.asked).toHaveLength(0)
    await answerTurn('The build failed because of esbuild.')
    expect(asked(0).request).toMatchObject({ prompts: ['fix it'], answer: 'The build failed because of esbuild.' })
    asked(0).answer('esbuild build failure')
    await flush()
    expect(find()?.title).toBe('esbuild build failure')
  })

  it('takes the next answer when the first turn failed', async () => {
    await send('fix it')
    await answerTurn('', false)
    expect(app.asked).toHaveLength(0)
    await send('go on')
    await answerTurn('Fixed the login page.')
    expect(asked(0).request).toMatchObject({ prompts: ['fix it'], answer: 'Fixed the login page.' })
  })

  it('leaves a name given before the first answer', async () => {
    await send('fix it')
    useWorkspace.getState().updateThread('t', { title: 'Mine' })
    await answerTurn('Fixed the login page.')
    expect(app.asked).toHaveLength(0)
  })

  it('keeps a rename that came while the title was written', async () => {
    await send(LONG)
    useWorkspace.getState().updateThread('t', { title: 'Mine' })
    asked(0).answer('Dark mode switch')
    await flush()
    expect(find()?.title).toBe('Mine')
  })

  it('does not bring a deleted thread back', async () => {
    await send(LONG)
    deleteThread('t')
    asked(0).answer('Dark mode switch')
    await flush()
    expect(find()).toBeUndefined()
  })

  it('changes only the title when the account changed meanwhile', async () => {
    await send(LONG)
    useWorkspace.getState().updateThread('t', { choice: choice('other') })
    asked(0).answer('Dark mode switch')
    await flush()
    expect(find()).toMatchObject({ title: 'Dark mode switch', choice: { instanceId: 'other' } })
  })

  it('leaves a thread that became a job meanwhile', async () => {
    await send(LONG)
    useJobs.setState({ jobs: [{ id: 'j', threadId: 't' } as unknown as Job] })
    asked(0).answer('Dark mode switch')
    await flush()
    expect(find()?.title).toBe(LONG)
  })

  it('keeps the first line without a toast when it fails', async () => {
    await send(LONG)
    asked(0).fail()
    await flush()
    expect(find()?.title).toBe(LONG)
    expect(app.toasts).toBe(0)
  })

  it('asks nothing while the setting is off', async () => {
    useSettings.setState({ threadTitles: false })
    await send(LONG)
    expect(app.asked).toHaveLength(0)
  })
})

describe('who writes the title', () => {
  it('asks nobody for an agent without a small model until one is picked', async () => {
    load({ agent: 'gemini', choice: choice('gemini') })
    await send(LONG)
    expect(app.asked).toHaveLength(0)
    expect(newTitleState(find() as Thread)).toBe('blocked')
    useSettings.setState({ titleAgent: 'claude', titleInstance: 'other', titleModel: 'sonnet' })
    writeNewTitle('t')
    await flush()
    expect(asked(0).request).toMatchObject({ account: { instanceId: 'other' }, model: 'sonnet' })
  })

  it('does not ask another account when the thread’s own one is gone', async () => {
    load({ choice: choice('deleted') })
    writeNewTitle('t')
    await flush()
    expect(app.asked).toHaveLength(0)
  })
})

describe('threads whose title stays', () => {
  const project = (patch: Partial<Project>) => ({ id: 'p', name: 'P', path: '/p', ...patch }) as unknown as Project

  it.each<[string, Partial<Thread>]>([
    ['a sub-thread', { parent: aSub('s').parent }],
    ['a helper', { helper: { role: 'plan', jobId: null } }],
    ['a bot chat', { bot: { botId: 'b', role: 'chat', side: true } }],
    ['an automation run', { schedule: { scheduleId: 's', role: 'run' } }],
    ['an imported thread', { imported: { source: 'claude', sessionId: 'x', resumed: true, importedAt: 1 } }],
    ['a thread of another computer', { environmentId: 'e' }],
    ['a thread that runs on another computer', { runsOn: 'e' }],
    ['a copy another computer runs here', { projectId: 'p' as Project['id'] }]
  ])('%s', (_name, patch) => {
    load({ items: [aPrompt(LONG)], ...patch })
    useWorkspace.setState({ projects: [project({ mirror: true })] })
    expect(newTitleState(find() as Thread)).toBe('none')
  })

  it('a job', () => {
    load({ items: [aPrompt(LONG)] })
    useJobs.setState({ jobs: [{ id: 'j', threadId: 't' } as unknown as Job] })
    expect(newTitleState(find() as Thread)).toBe('none')
  })
})

describe('Write a new title', () => {
  it('sends the first and the last two prompts, without what Mood Code wrote itself', () => {
    const items = [
      aPrompt('one'),
      aReply('r'),
      aPrompt('two'),
      aPrompt('handed', { handoff: true }),
      aPrompt('three'),
      aPrompt('results', { wake: true }),
      aPrompt('four')
    ]
    expect(promptsForNewTitle(items)).toEqual(['one', 'three', 'four'])
    expect(promptsForNewTitle([aPrompt('one'), aPrompt('two')])).toEqual(['one', 'two'])
    expect(promptsForNewTitle([])).toEqual([])
  })

  it('replaces a written title and asks once for two clicks', async () => {
    load({ title: 'Old', items: [aPrompt(LONG)] })
    writeNewTitle('t')
    writeNewTitle('t')
    await flush()
    expect(app.asked).toHaveLength(1)
    asked(0).answer('New')
    await flush()
    expect(find()?.title).toBe('New')
    writeNewTitle('t')
    await flush()
    expect(app.asked).toHaveLength(2)
  })
})

describe('firstAnswerOf', () => {
  it('is the last text of the first answered turn only', () => {
    expect(firstAnswerOf([aPrompt('a'), aReply('Let me look'), aReply('Found it')])).toBe('Found it')
    expect(firstAnswerOf([aPrompt('a'), aReply('x'), aPrompt('b'), aReply('y')])).toBeNull()
    expect(firstAnswerOf([aPrompt('a')])).toBeNull()
  })

  it('does not count what a turn said before it was stopped', () => {
    const stopped = aPrompt('fix it', { turn: { durationMs: 1, status: 'stopped', costUsd: null } })
    expect(firstAnswerOf([stopped, aReply('Let me look'), aPrompt('go on'), aReply('Fixed')])).toBe('Fixed')
  })
})
