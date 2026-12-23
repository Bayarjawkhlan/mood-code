import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@/lib/test-page'
import { requestFrom } from '@/features/bots/caps'
import { useBots } from '@/features/bots/store'
import { useMemory } from '@/features/memory/store'
import type * as PullRequests from '@/features/pull-requests/utils'
import { useSettings } from '@/features/settings/store'
import { useSplits } from '@/features/splits/store'
import { useApprovals } from '@/features/threads/store'
import { childThreadId } from '@/features/threads/tool-runs'
import {
  answerApproval,
  closeSession,
  continueInProjectFolder,
  removeQueued,
  sendPrompt,
  sendQueuedNow,
  submitPrompt,
  watchAutoSettle
} from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread, ThreadHandoffItem, ThreadQuestionItem, ToolItem } from '@/features/workspace/types'
import { settleThread } from '@/features/workspace/utils'
import { watchSettledWorktrees } from '@/features/worktrees/settled'
import type * as Ipc from '@/lib/ipc'
import type {
  Bot,
  OpenSessionRequest,
  SessionEvent,
  SubThreadPlanRequest,
  SubThreadResultRequest,
  ThreadToolCall,
  ThreadToolReply
} from '@/lib/ipc'
import { AUTO_CLOSE_MS } from './constants'
import { aPrompt, aSub, aThread, link, waitingSub } from './fixtures'
import { useAutoClose, useParentRemoval } from './store'
import { answerHandoff, answerThreadQuestion, askAboutSubThreads, removeParent, watchOrchestration } from './utils'

const app = vi.hoisted(() => ({
  onCall: null as ((call: ThreadToolCall) => void) | null,
  sessions: new Map<string, (event: SessionEvent) => void>(),
  sent: [] as Array<{ threadId: string; text: string }>,
  closed: [] as Array<string>,
  cleaned: [] as Array<string>,
  replies: new Map<number, (reply: ThreadToolReply) => void>(),
  worktrees: 0,
  isCallSeen: true,
  holdsStop: false,
  opened: [] as Array<OpenSessionRequest>,
  checkAsked: vi.fn(),
  setAccess: vi.fn(),
  onResult: vi.fn(),
  plan: vi.fn(),
  onMerged: null as ((threadIds: ReadonlyArray<string>) => void) | null,
  approve: vi.fn()
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    threadsAttach: (onCall: (call: ThreadToolCall) => void) => {
      app.onCall = onCall
    },
    threadsReply: (callId: number, reply: ThreadToolReply) => {
      app.replies.get(callId)?.(reply)
      return app.isCallSeen
    },
    threadsPlan: (request: SubThreadPlanRequest) =>
      app.plan(request) ?? {
        type: 'start',
        instanceId: 'claude:default',
        kind: 'claude',
        reason: { provider: { kind: 'parent' }, account: { kind: 'onlyAccount' } },
        access: request.parentAccess,
        depth: request.parentDepth + 1,
        queued: false,
        waitsOn: []
      },
    memoryProjectFolders: (paths: Array<string>) =>
      Object.fromEntries(paths.map((path) => [path, path.split('/').at(-1)])),
    memoryCheckAsked: (path: string) => app.checkAsked(path) ?? { type: 'open' },
    memorySetAccess: (...args: Array<never>) => app.setAccess(...args) ?? [],
    threadsResult: async (request: SubThreadResultRequest) => ({
      ...(await app.onResult()),
      text: `${request.title}: ${request.cutOff ? 'cut off' : (request.report?.status ?? request.outcome)}: ${request.reply}`,
      wake: !request.wake ? 'off' : request.parentRunning ? 'afterTurn' : 'now',
      status: request.report?.status ?? (request.outcome === 'done' ? 'completed' : 'failed')
    }),
    threadsApproval: () => ({ exact: 'pnpm test', refusal: null }),
    threadsApprove: app.approve,
    worktreeFromParent: () => {
      app.worktrees += 1
      return { base: 'main', branch: 'mood/x', path: '/wt', root: '/wt' }
    },
    worktreeUnmerged: () => 2,
    worktreeCleanup: (_root: string, target: string) => {
      app.cleaned.push(target)
      return { kind: 'removed' }
    },
    scratchDir: () => '/scratch',
    sessionOpen: (request: OpenSessionRequest, onEvent: (event: SessionEvent) => void) => {
      app.opened.push(request)
      app.sessions.set(request.sessionId, onEvent)
      return { providerSessionId: 'x', running: false, pendingStart: null }
    },
    sessionSend: (threadId: string, _id: string, text: string) => {
      app.sent.push({ threadId, text })
    },
    sessionInterrupt: (threadId: string) => {
      if (app.holdsStop) return
      app.sessions.get(threadId)?.({ type: 'turnDone', ok: false, stopped: true, costUsd: null, durationMs: null })
    },
    sessionClose: (threadId: string) => {
      app.closed.push(threadId)
    }
  }
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...args: Array<never>) =>
          Promise.resolve(known[name]?.(...args) ?? null)
    }
  )
  return { ...actual, ipc }
})

vi.mock('@/features/pull-requests/utils', async (original) => ({
  ...(await original<typeof PullRequests>()),
  onPullRequestsMerged: (listener: (threadIds: ReadonlyArray<string>) => void) => {
    app.onMerged = listener
    return () => undefined
  }
}))

vi.mock('@/features/notifications/utils', () => ({ notify: () => Promise.resolve(false) }))

const thread = (id: string) => useWorkspace.getState().threads.find((item) => item.id === id)

const must = (id: string): Thread => {
  const found = thread(id)
  if (!found) throw new Error(`No thread ${id}`)
  return found
}

const subsOf = (id: string) => useWorkspace.getState().threads.filter((item) => item.parent?.threadId === id)

const settle = () => vi.advanceTimersByTimeAsync(20)

let nextCall = 0

const callTool = (threadId: string, tool: ThreadToolCall['tool'], args: unknown = {}) => {
  nextCall += 1
  const callId = nextCall
  const reply = new Promise<ThreadToolReply>((resolve) => app.replies.set(callId, resolve))
  app.onCall?.({ callId, threadId, tool, args })
  return reply
}

const say = (threadId: string, text: string) =>
  app.sessions.get(threadId)?.({ type: 'text', text, parentToolUseId: null })

const endTurn = async (threadId: string, how: 'done' | 'failed' | 'stopped' = 'done') => {
  app.sessions.get(threadId)?.({
    type: 'turnDone',
    ok: how === 'done',
    stopped: how === 'stopped',
    costUsd: null,
    durationMs: null
  })
  await settle()
}

const start = (threads: Array<Thread>) => {
  useWorkspace.setState({ threads, projects: [] })
  unwatch = watchOrchestration()
  return settle()
}

const runTurn = async (threadId: string, text = 'go') => {
  sendPrompt(threadId, { text, images: [], by: 'owner', typed: true })
  await settle()
}

const createSub = async (parentId: string, args: Record<string, unknown> = {}) => {
  const reply = await callTool(parentId, 'thread_create', { prompt: 'Write tests', title: 'Tests', ...args })
  await settle()
  const id = /sub-thread (\S+) /.exec(reply.text)?.[1] ?? ''
  return { reply, id }
}

const lastSent = (threadId: string) => app.sent.findLast((entry) => entry.threadId === threadId)?.text ?? ''

let unwatch = () => undefined as void

beforeEach(() => {
  vi.useFakeTimers()
  app.sessions.clear()
  app.sent.length = 0
  app.closed.length = 0
  app.cleaned.length = 0
  app.worktrees = 0
  app.isCallSeen = true
  app.holdsStop = false
  app.approve.mockReset()
  app.opened.length = 0
  app.checkAsked.mockReset()
  app.setAccess.mockReset()
  app.onResult.mockReset()
  app.plan.mockReset()
  useMemory.setState(useMemory.getInitialState())
  useSettings.getState().update({ subThreadsMax: 6, subThreadsAutoClose: true, coordinatorsApprove: false })
})

afterEach(async () => {
  unwatch()
  useWorkspace.setState({ threads: [] })
  for (const id of app.sessions.keys()) void closeSession(id)
  await vi.runAllTimersAsync()
  useApprovals.setState({ byThread: {} })
  useParentRemoval.getState().close()
  vi.useRealTimers()
})

describe('results', () => {
  it('holds a result while the parent works and sends it with the next prompt after a failed turn', async () => {
    await start([aThread('p')])
    await runTurn('p')
    const { id } = await createSub('p')
    say(id, 'All good')
    await endTurn(id)
    expect(must('p').items.at(-1)).toMatchObject({ kind: 'threadResult', delivered: false })
    const before = app.sent.length
    await endTurn('p', 'failed')
    expect(app.sent).toHaveLength(before)
    await runTurn('p', 'what now?')
    expect(lastSent('p')).toContain('All good')
    expect(lastSent('p').endsWith('what now?')).toBe(true)
    expect(must('p').items.findLast((item) => item.kind === 'user')).toMatchObject({ text: 'what now?' })
    expect(must('p').items.find((item) => item.kind === 'threadResult')).toMatchObject({ delivered: true })
  })

  it('wakes an idle parent, with the report instead of how the turn ended', async () => {
    await start([aThread('p')])
    await runTurn('p')
    const { id } = await createSub('p')
    await endTurn('p')
    await callTool(id, 'thread_report', { status: 'failed', summary: 'Two tests fail' })
    await endTurn(id)
    expect(lastSent('p')).toContain('Tests: failed')
    expect(must('p').turnStartedAt).not.toBeNull()
    expect((await callTool('p', 'thread_list')).text).toContain('failed (“Two tests fail”)')
  })

  it('sends a result the usual way when the parent was stopped while it waited for it', async () => {
    await start([aThread('p')])
    await runTurn('p')
    const { id } = await createSub('p')
    const waiting = callTool('p', 'thread_wait')
    await settle()
    await endTurn('p', 'stopped')
    expect(await waiting).toMatchObject({ isError: true })
    say(id, 'All good')
    await endTurn(id)
    expect(lastSent('p')).toContain('All good')
  })

  it('holds a result again when its turn was stopped before the agent read it', async () => {
    await start([aThread('p')])
    const { id } = await createSub('p')
    say(id, 'All good')
    await endTurn(id)
    const result = () => must('p').items.find((item) => item.kind === 'threadResult')
    expect(result()).toMatchObject({ delivered: true })
    await endTurn('p', 'stopped')
    expect(result()).toMatchObject({ delivered: false })
    await runTurn('p', 'go on')
    expect(lastSent('p')).toContain('All good')
    say('p', 'Thanks')
    await endTurn('p', 'stopped')
    expect(result()).toMatchObject({ delivered: true })
  })

  it('tells the parent about a turn that quitting cut off, without starting it', async () => {
    await start([aThread('p'), aSub('a', { title: 'Cut', cutOff: true, lastTurnStatus: 'stopped' })])
    expect(must('p').items).toMatchObject([{ kind: 'threadResult', text: 'Cut: cut off: null', delivered: false }])
    expect(must('p').turnStartedAt).toBeNull()
    expect(must('a').cutOff).toBeUndefined()
  })
})

describe('project_ask', () => {
  const project = (id: string, patch: Partial<Project> = {}) =>
    ({ id, name: id.toUpperCase(), path: `/p/${id}`, ...patch }) as unknown as Project
  const shop = project('shop')
  const teka = project('teka')

  const startIn = async (caller: Partial<Thread> = {}, others: Array<Thread> = []) => {
    await start([aThread('p', { projectId: shop.id, items: [aPrompt('go', { by: 'owner' })], ...caller }), ...others])
    useWorkspace.setState({ projects: [shop, teka, project('far', { environmentId: 'mac-mini' })] })
  }

  const askTeka = async (args: Record<string, unknown> = {}) => {
    const reply = await callTool('p', 'project_ask', { project: 'teka', question: 'Which port?', ...args })
    await settle()
    return reply
  }

  const refuses = async (words: string, args?: Record<string, unknown>) => {
    expect(await askTeka(args)).toMatchObject({ isError: true, text: expect.stringContaining(words) as string })
    expect(subsOf('p')).toEqual([])
    expect(app.opened).toEqual([])
  }

  it('starts a thread that only reads there, and brings its answer back as a result', async () => {
    await startIn()
    const reply = await askTeka()
    expect(reply.isError).toBe(false)
    const [made] = subsOf('p')
    expect(made).toMatchObject({
      projectId: null,
      asks: { projectId: teka.id },
      extraDirs: ['/p/teka'],
      parent: { depth: 1, workspace: 'shared' }
    })
    expect(app.opened).toMatchObject([
      { cwd: '/scratch', asks: { name: 'TEKA', path: '/p/teka' }, memory: null, options: { access: 'supervised' } }
    ])
    const id = made?.id ?? ''
    expect(childThreadId({ kind: 'tool', name: 'mcp__mood-code__project_ask', output: reply.text } as ToolItem)).toBe(
      id
    )
    expect(lastSent(id)).toContain('memory_read on teka/SOUL')
    expect(lastSent(id).endsWith('Which port?')).toBe(true)
    say(id, 'Port 80')
    await endTurn(id)
    expect(must('p').items.find((item) => item.kind === 'threadResult')).toMatchObject({ threadId: id })
    expect(lastSent('p')).toContain('Port 80')
  })

  it('lets the thread that answers ask, start and send nothing', async () => {
    await startIn()
    await askTeka()
    const id = subsOf('p')[0]?.id ?? ''
    for (const tool of ['project_ask', 'thread_create', 'thread_send', 'thread_read', 'job_create'] as const)
      expect(await callTool(id, tool, { project: 'shop', question: 'x', prompt: 'x' })).toEqual({
        text: 'This thread only reads.',
        isError: true
      })
  })

  it('says the same about a project that is closed as about one that does not exist', async () => {
    await startIn()
    await refuses('There is no project "nope" to ask', { project: 'nope' })
    useMemory.getState().setProjectShared(teka.id, false)
    await refuses('There is no project "teka" to ask')
    useMemory.getState().setProjectShared(teka.id, true)
    useMemory.getState().setProjectEnabled(teka.id, false)
    await refuses('There is no project "teka" to ask')
    await refuses('There is no project "far" to ask', { project: 'far' })
    expect(app.checkAsked).not.toHaveBeenCalled()
  })

  it('passes on what Rust refuses, and what the limits refuse', async () => {
    await startIn()
    app.checkAsked.mockReturnValueOnce({ type: 'refused', reason: 'TEKA is archived, so it cannot be asked' })
    await refuses('TEKA is archived')
    app.plan.mockReturnValueOnce({ type: 'refused', reason: 'Every Claude Code account is at its usage limit' })
    await refuses('usage limit')
    await refuses('already works in SHOP', { project: 'shop' })
  })

  it('needs memory in the thread that asks', async () => {
    await startIn()
    useMemory.getState().setProjectEnabled(shop.id, false)
    await refuses('Memory is off')
    useMemory.getState().setProjectEnabled(shop.id, true)
    useMemory.getState().update({ enabled: false })
    await refuses('Memory is off')
  })

  it('uses the free slots like any sub-thread', async () => {
    useSettings.getState().update({ subThreadsMax: 1 })
    await startIn({}, [aSub('s', { turnStartedAt: Date.now() })])
    expect((await askTeka()).text).toContain('waits for a free slot')
    expect(app.opened).toEqual([])
  })

  it('is not for work of other people or of an automation', async () => {
    const request = requestFrom('github', 'mallory', 'full')
    await startIn({ items: [aPrompt('go', { request })] })
    await refuses('Other people take part')
    unwatch()
    await startIn({ schedule: { scheduleId: 's', role: 'run' } })
    await refuses('An automation works alone')
    unwatch()
    await startIn({ parent: link({ threadId: 'run' }) }, [
      aThread('run', { schedule: { scheduleId: 's', role: 'run' } })
    ])
    await refuses('An automation works alone')
  })

  it('lets a bot ask only its own projects, and only for its owner', async () => {
    const bot = (ids: Array<string>) =>
      useBots.setState({ bots: [{ id: 'b', projects: ids.map((id) => ({ id })) } as unknown as Bot] })
    const chat = { projectId: null, bot: { botId: 'b', role: 'chat' } } as const
    bot([shop.id])
    await startIn(chat)
    await refuses('There is no project "teka" to ask')
    bot([teka.id])
    const request = requestFrom('github', 'mallory', 'supervised')
    useWorkspace.getState().changeThread('p', (chatNow) => ({ ...chatNow, items: [aPrompt('go', { request })] }))
    await refuses('Other people take part')
    useWorkspace.getState().changeThread('p', (chatNow) => ({ ...chatNow, items: [aPrompt('go', { by: 'owner' })] }))
    expect((await askTeka()).isError).toBe(false)
    useBots.setState({ bots: [] })
  })

  it('takes an agent that can be kept from writing when the asking one cannot', async () => {
    await startIn({ agent: 'gemini', choice: null })
    app.plan.mockReturnValueOnce({ type: 'refused', reason: 'Settings do not allow it' })
    expect((await askTeka()).isError).toBe(false)
    expect(app.plan.mock.calls.map(([request]) => (request as SubThreadPlanRequest).hint)).toEqual(['claude', 'codex'])
  })
})

describe('project_ask, once the project is closed', () => {
  const project = (id: string, patch: Partial<Project> = {}) =>
    ({ id, name: id.toUpperCase(), path: `/p/${id}`, ...patch }) as unknown as Project
  const shop = project('shop')
  const teka = project('teka')
  const inner = project('inner', { path: '/p/teka/inner' })
  const SECRET = 'The port is named plum-port'

  const ask = async () => {
    await start([aThread('p', { projectId: shop.id, items: [aPrompt('go', { by: 'owner', sentAt: Date.now() })] })])
    useWorkspace.setState({ projects: [shop, teka, inner] })
    const reply = await callTool('p', 'project_ask', { project: 'teka', question: 'Which port?' })
    expect(reply.isError).toBe(false)
    await settle()
    return subsOf('p')[0]?.id ?? ''
  }

  const closings: Array<[string, () => void]> = [
    ['sharing is switched off', () => useMemory.getState().setProjectShared(teka.id, false)],
    ['its memory is switched off', () => useMemory.getState().setProjectEnabled(teka.id, false)],
    ['memory is switched off', () => useMemory.getState().update({ enabled: false })],
    ['it is archived', () => useWorkspace.setState({ projects: [shop, { ...teka, archived: true }, inner] })],
    ['it is removed', () => useWorkspace.setState({ projects: [shop, inner] })],
    [
      'a project inside it is closed',
      () => {
        app.checkAsked.mockReturnValue({ type: 'unknown' })
        useMemory.getState().setProjectShared(inner.id, false)
      }
    ]
  ]

  const result = () => must('p').items.find((item) => item.kind === 'threadResult')

  const isLeftOut = () => {
    expect(result()).toMatchObject({ status: 'failed', text: expect.stringContaining('no longer be asked') as string })
    expect(JSON.stringify([must('p').items, app.sent.filter(({ threadId }) => threadId === 'p')])).not.toContain(
      'plum-port'
    )
  }

  it.each(closings)('stops the thread that answers when %s, and leaves out what it said', async (_when, close) => {
    const id = await ask()
    say(id, SECRET)
    await settle()
    close()
    await settle()
    expect(must(id)).toMatchObject({ turnStartedAt: null, lastTurnStatus: 'stopped' })
    isLeftOut()
  })

  it.each(closings)('leaves out an answer that waits for the asker when %s', async (_when, close) => {
    const id = await ask()
    await runTurn('p')
    say(id, SECRET)
    await endTurn(id)
    expect(result()).toMatchObject({ delivered: false, text: expect.stringContaining('plum-port') as string })
    close()
    await settle()
    isLeftOut()
    await endTurn('p')
    expect(lastSent('p')).toContain('no longer be asked')
    isLeftOut()
  })

  it.each(closings)('hands out nothing over thread_wait, thread_read and thread_send when %s', async (_when, close) => {
    const id = await ask()
    say(id, SECRET)
    await endTurn(id)
    const before = await callTool('p', 'thread_read', { threadId: id })
    expect(before.text).toContain('plum-port')
    close()
    const sent = app.sent.length
    for (const tool of ['thread_wait', 'thread_read', 'thread_send'] as const) {
      const reply = await callTool('p', tool, { threadId: id, threadIds: [id], message: 'And the host?' })
      expect(reply.text).toContain('no longer be asked')
      expect(reply.text).not.toContain('plum-port')
    }
    expect(app.sent).toHaveLength(sent)
  })

  it('asks Rust once more when the answer is done, as a folder can change without the page', async () => {
    const id = await ask()
    say(id, SECRET)
    app.checkAsked.mockReturnValue({ type: 'unknown' })
    await endTurn(id)
    isLeftOut()
  })

  it('leaves out an answer when a project inside is closed while the result is written', async () => {
    const id = await ask()
    say(id, SECRET)
    app.onResult.mockImplementationOnce(() => {
      app.checkAsked.mockReturnValue({ type: 'unknown' })
      useMemory.getState().setProjectShared(inner.id, false)
    })
    await endTurn(id)
    isLeftOut()
  })

  it('asks Rust again when a project is closed while it answers', async () => {
    const id = await ask()
    say(id, SECRET)
    app.checkAsked.mockImplementationOnce(() => {
      app.checkAsked.mockReturnValue({ type: 'unknown' })
      useMemory.getState().setProjectShared(inner.id, false)
      return { type: 'open' }
    })
    await endTurn(id)
    isLeftOut()
  })

  it('leaves out an answer again when the turn that carried it failed unread', async () => {
    const id = await ask()
    say(id, SECRET)
    await endTurn(id)
    expect(lastSent('p')).toContain('plum-port')
    useMemory.getState().setProjectShared(teka.id, false)
    await endTurn('p', 'failed')
    await runTurn('p')
    expect(lastSent('p')).not.toContain('plum-port')
    expect(lastSent('p')).toContain('no longer be asked')
  })

  it.each([false, true])(
    'checks again before an answer goes out after a removed worktree (closed: %s)',
    async (closed) => {
      for (const goOn of [() => continueInProjectFolder('p'), () => runTurn('p', 'Go on')]) {
        app.sent.length = 0
        useMemory.setState(useMemory.getInitialState())
        const id = await ask()
        useWorkspace.getState().updateThread('p', { removedWorktree: { base: 'main', branch: 'mood/x' } })
        say(id, SECRET)
        await endTurn(id)
        expect(must('p').items.at(-1)).toMatchObject({ action: { kind: 'projectFolder' } })
        expect(app.sent.filter(({ threadId }) => threadId === 'p')).toEqual([])
        if (closed) useMemory.getState().setProjectShared(teka.id, false)
        await settle()
        void goOn()
        useWorkspace.getState().updateThread('p', { removedWorktree: undefined })
        await settle()
        if (must('p').turnStartedAt === null) await runTurn('p', 'Go on')
        const said = lastSent('p').split('plum-port').length - 1
        expect(said).toBe(closed ? 0 : 1)
        expect(lastSent('p').includes('no longer be asked')).toBe(closed)
        unwatch()
        for (const session of app.sessions.keys()) void closeSession(session)
      }
    }
  )

  it('says the same about a closed project inside as about one that does not exist, and waits for the saved list', async () => {
    await start([aThread('p', { projectId: shop.id, items: [aPrompt('go', { by: 'owner' })] })])
    useWorkspace.setState({ projects: [shop, teka] })
    const askFor = (name: string) => callTool('p', 'project_ask', { project: name, question: 'Which port?' })
    app.checkAsked.mockReturnValueOnce({ type: 'unknown' })
    expect((await askFor('teka')).text.replace('teka', 'nope')).toBe((await askFor('nope')).text)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    app.setAccess.mockImplementation(() => Promise.reject(new Error('full')))
    useMemory.getState().setProjectShared(shop.id, false)
    expect(await askFor('teka')).toMatchObject({ isError: true })
    expect(subsOf('p')).toEqual([])
    vi.restoreAllMocks()
  })
})

describe('the limits of project_ask', () => {
  const project = (id: string) => ({ id, name: id.toUpperCase(), path: `/p/${id}` }) as unknown as Project

  const begin = async () => {
    await start([aThread('p', { projectId: project('shop').id })])
    useWorkspace.setState({ projects: [project('shop'), project('teka')] })
    useSettings.getState().update({ subThreadsMax: 20 })
    await runTurn('p')
  }

  const ask = (question: string) => callTool('p', 'project_ask', { project: 'teka', question })

  const notices = (id: string) => must(id).items.filter((item) => item.kind === 'notice')

  it('allows ten questions for one prompt, and a woken turn starts no new count', async () => {
    await begin()
    const replies = await Promise.all(Array.from({ length: 12 }, (_, index) => ask(`Question ${index}`)))
    await settle()
    expect(replies.filter((reply) => !reply.isError)).toHaveLength(10)
    expect(subsOf('p')).toHaveLength(10)
    expect(replies.at(-1)?.text).toContain('they are used up')
    expect(notices('p')).toMatchObject([{ text: expect.stringContaining('10 questions') as string }])

    const first = subsOf('p')[0]?.id ?? ''
    await endTurn('p')
    say(first, 'Port 80')
    await endTurn(first)
    expect(must('p').items.findLast((item) => item.kind === 'user')).toMatchObject({ wake: true })
    expect((await ask('After waking')).isError).toBe(true)
    expect(await callTool('p', 'thread_send', { threadId: first, message: 'And the host?' })).toMatchObject({
      isError: true
    })
    expect(notices('p')).toHaveLength(1)

    await endTurn('p')
    await runTurn('p', 'Now something else')
    expect((await ask('With a new prompt')).isError).toBe(false)
  })

  it('stops a question after ten minutes and tells the agent and the user', async () => {
    await begin()
    await ask('Which port?')
    await settle()
    const id = subsOf('p')[0]?.id ?? ''
    await endTurn('p')
    await vi.advanceTimersByTimeAsync(9 * 60_000)
    expect(must(id).turnStartedAt).not.toBeNull()
    await vi.advanceTimersByTimeAsync(61_000)
    expect(must(id)).toMatchObject({ turnStartedAt: null, lastTurnStatus: 'stopped' })
    expect(must('p').items.filter((item) => item.kind === 'threadResult')).toMatchObject([{ status: 'failed' }])
    expect(lastSent('p')).toContain('failed')
    for (const told of ['p', id])
      expect(notices(told)).toContainEqual(
        expect.objectContaining({ text: expect.stringContaining('10 minutes') as string })
      )
  })

  it('lets the user ask there for as long as it takes', async () => {
    await begin()
    await ask('Which port?')
    await settle()
    const id = subsOf('p')[0]?.id ?? ''
    await endTurn(id)
    await runTurn(id, 'And why?')
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    expect(must(id).turnStartedAt).not.toBeNull()
  })
})

describe('thread_create', () => {
  it('makes one sub-thread when the agent retries a call that timed out', async () => {
    await start([aThread('p')])
    app.isCallSeen = false
    const first = await createSub('p')
    app.isCallSeen = true
    const second = await createSub('p')
    expect(second.id).toBe(first.id)
    expect(app.worktrees).toBe(1)
    const named = await Promise.all([createSub('p', { requestId: 'r' }), createSub('p', { requestId: 'r' })])
    expect(named[0].id).toBe(named[1].id)
    expect((await callTool('p', 'thread_create', { prompt: 'x', requestId: 'r' })).text).toContain('already done')
    expect(subsOf('p')).toHaveLength(2)
  })

  it('starts a phase when the one before it completed, and blocks it when that failed', async () => {
    await start([aThread('p')])
    const one = await createSub('p', { title: 'One' })
    const two = await createSub('p', { title: 'Two', dependsOn: [one.id] })
    const three = await createSub('p', { title: 'Three', dependsOn: [two.id] })
    expect(two.reply.text).toContain('waiting for "One"')
    expect(must(two.id).turnStartedAt).toBeNull()
    say(one.id, 'The plan is ready')
    await endTurn(one.id)
    expect(must(two.id).turnStartedAt).not.toBeNull()
    expect(lastSent(two.id)).toContain('Sub-thread "One"')
    expect(lastSent(two.id)).toContain('/wt')
    expect(lastSent(two.id)).toContain('The plan is ready')
    await endTurn(two.id, 'stopped')
    expect(must(three.id).parent).toMatchObject({ blockedBy: { title: 'Two', reason: 'failed' } })
    expect(must(three.id).items).toEqual([])
    expect(must('p').items).toContainEqual(expect.objectContaining({ kind: 'threadResult', status: 'blocked' }))
    await callTool('p', 'thread_send', { threadId: three.id, message: 'Do it anyway' })
    await settle()
    expect(lastSent(three.id)).toContain('Write tests')
    expect(must(three.id).queue).toHaveLength(1)
  })

  it('stops one whose prompt the user removed, and blocks what waited for it', async () => {
    await start([aThread('p')])
    const one = await createSub('p', { title: 'One' })
    const two = await createSub('p', { title: 'Two', dependsOn: [one.id] })
    const three = await createSub('p', { title: 'Three', dependsOn: [two.id] })
    removeQueued(two.id, must(two.id).queue[0]?.id ?? '')
    await settle()
    expect(must(two.id)).toMatchObject({ lastTurnStatus: 'stopped', turnStartedAt: null })
    expect(must(two.id).parent?.waiting).toBeUndefined()
    expect(must(three.id).parent).toMatchObject({ blockedBy: { title: 'Two', reason: 'failed' } })
    const told = must('p').items.filter((item) => item.kind === 'threadResult' && item.threadId === two.id)
    expect(told).toHaveLength(1)
  })

  it('queues a message for a working thread, or stops the turn and sends it right away', async () => {
    await start([aThread('p')])
    await runTurn('p', 'one')
    submitPrompt('p', { text: 'two', images: [], attachments: [] })
    submitPrompt('p', { text: 'three', images: [], attachments: [] }, true)
    await settle()
    expect(app.sent.map((sent) => sent.text)).toEqual(['one', 'three'])
    expect(must('p').queue.map((item) => item.text)).toEqual(['two'])
    expect(must('p').turnStartedAt).not.toBeNull()
  })

  describe('two messages sent right away before the turn has stopped', () => {
    const sendNow = (text: string) => submitPrompt('p', { text, images: [], attachments: [] }, true)
    const sentTexts = () => app.sent.map((sent) => sent.text)
    const queued = () => must('p').queue.map((item) => item.text)

    beforeEach(async () => {
      await start([aThread('p')])
      await runTurn('p', 'one')
      app.holdsStop = true
      sendNow('two')
      sendNow('three')
    })

    it('go out in the order they were typed', async () => {
      await endTurn('p', 'stopped')
      expect(sentTexts()).toEqual(['one', 'two'])
      await endTurn('p')
      expect(sentTexts()).toEqual(['one', 'two', 'three'])
      expect(queued()).toEqual([])
    })

    it('keep the second in the queue when the first fails, and send it before a later one', async () => {
      await endTurn('p', 'stopped')
      sendNow('four')
      await endTurn('p', 'failed')
      expect(sentTexts()).toEqual(['one', 'two', 'three'])
      await endTurn('p')
      expect(sentTexts()).toEqual(['one', 'two', 'three', 'four'])
      expect(queued()).toEqual([])
    })

    it('send the second when the first is taken out of the queue', async () => {
      removeQueued('p', must('p').queue[0]?.id ?? '')
      sendNow('four')
      await endTurn('p', 'stopped')
      await endTurn('p')
      expect(sentTexts()).toEqual(['one', 'three', 'four'])
    })
  })

  it('starts a waiting one when the user sends its prompt now', async () => {
    await start([aThread('p')])
    const one = await createSub('p', { title: 'One' })
    const two = await createSub('p', { title: 'Two', dependsOn: [one.id] })
    sendQueuedNow(two.id, must(two.id).queue[0]?.id ?? '')
    await settle()
    expect(must(two.id).turnStartedAt).not.toBeNull()
    expect(must('p').items).toEqual([])
  })

  it('keeps the bot, the person who asked and their cap on what a worker starts', async () => {
    const bot = { botId: 'b', role: 'worker' as const, source: 'github' as const, requester: 'octocat' }
    const choice = {
      instanceId: 'claude:default',
      model: null,
      effort: null,
      fast: false,
      ultracode: false,
      access: 'supervised' as const
    }
    await start([aThread('w', { bot, choice, parent: link({ threadId: 'chat' }) })])
    const { id } = await createSub('w')
    expect(must(id).bot).toEqual(bot)
    expect(must(id).choice?.access).toBe('supervised')
    expect((await callTool('w', 'thread_handoff', { goal: 'g', context: 'c', nextSteps: 'n' })).text).toContain(
      'octocat'
    )
  })
})

describe('a thread whose pull request was merged', () => {
  const view = (id: string | null) => useWorkspace.setState({ viewingThreadId: id })
  let stop = () => undefined as void

  beforeEach(async () => {
    useSettings.getState().update({ settleMerged: true })
    await start([aThread('p'), aThread('other')])
    view('p')
    stop = watchAutoSettle()
  })

  afterEach(() => {
    stop()
    useSettings.getState().update({ settleMerged: false })
    view(null)
  })

  it('settles once the owner looks elsewhere, also when the agent merged it in a turn', async () => {
    await runTurn('p', 'merge it')
    await vi.advanceTimersByTimeAsync(1000)
    app.onMerged?.(['p'])
    await endTurn('p')
    view('other')
    expect(must('p').settledAt).not.toBeNull()
  })

  it('stays when the owner went on with it, although that turn has ended', async () => {
    app.onMerged?.(['p'])
    await vi.advanceTimersByTimeAsync(1000)
    submitPrompt('p', { text: 'and now the docs', images: [], attachments: [] })
    await settle()
    await endTurn('p')
    view('other')
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)
    expect(must('p').settledAt).toBeNull()
  })

  it('stays when a message for it waits behind the turn that merged it', async () => {
    await runTurn('p', 'merge it')
    app.onMerged?.(['p'])
    submitPrompt('p', { text: 'and now the docs', images: [], attachments: [] })
    await endTurn('p', 'failed')
    view('other')
    expect(must('p').settledAt).toBeNull()
  })

  it('stays when another turn started after the merge', async () => {
    app.onMerged?.(['p'])
    await runTurn('p', 'from another thread')
    await endTurn('p')
    view('other')
    expect(must('p').settledAt).toBeNull()
  })
})

describe('questions', () => {
  it('gives the first answer to the sub-thread and tells the second it was late', async () => {
    await start([aThread('p')])
    const { id } = await createSub('p')
    const asking = callTool(id, 'thread_ask', { question: 'Which port?' })
    await settle()
    expect(lastSent('p')).toContain('Which port?')
    const question = must('p').items.find((item): item is ThreadQuestionItem => item.kind === 'threadQuestion')
    expect((await callTool('p', 'thread_list')).text).toContain('asked you: “Which port?”')
    answerThreadQuestion('p', question?.id ?? '', '8080')
    expect((await asking).text).toContain('8080')
    const late = await callTool('p', 'thread_reply', { threadId: id, questionId: question?.id, answer: '3000' })
    expect(late).toMatchObject({ isError: true })
    expect(late.text).toContain('The user already answered')
  })

  it('returns after ten minutes, and a later answer starts the sub-thread again', async () => {
    await start([aThread('p')])
    const { id } = await createSub('p')
    const asking = callTool(id, 'thread_ask', { question: 'Which port?' })
    await vi.advanceTimersByTimeAsync(600_000)
    expect((await asking).text).toContain('No answer yet')
    const results = () => must('p').items.filter((item) => item.kind === 'threadResult')
    await endTurn(id)
    expect(results()).toEqual([])
    const question = must('p').items.find((item): item is ThreadQuestionItem => item.kind === 'threadQuestion')
    await callTool('p', 'thread_reply', { threadId: id, questionId: question?.id, answer: '3000' })
    await settle()
    expect(lastSent(id)).toContain('3000')
    await endTurn(id)
    expect(results()).toHaveLength(1)
  })

  it('ends a wait early once, and not again for the same question', async () => {
    await start([aThread('p')])
    await runTurn('p')
    const { id } = await createSub('p')
    const waiting = callTool('p', 'thread_wait')
    await settle()
    void callTool(id, 'thread_ask', { question: 'Which port?' })
    expect((await waiting).text).toContain('Returned early')
    const again = callTool('p', 'thread_wait', { timeoutSeconds: 5 })
    await vi.advanceTimersByTimeAsync(5000)
    expect((await again).text).toContain('Timed out')
  })
})

describe('approvals', () => {
  const ask = (threadId: string) =>
    app.sessions.get(threadId)?.({
      type: 'approvalRequested',
      requestId: '1',
      kind: 'command',
      tool: 'Bash',
      detail: 'pnpm test'
    })

  it('wakes the parent only when coordinators may approve', async () => {
    await start([aThread('p')])
    const { id } = await createSub('p')
    ask(id)
    await settle()
    expect(lastSent('p')).toBe('')
    expect((await callTool('p', 'thread_list')).text).toContain('needs approval for Bash')
    useSettings.getState().update({ coordinatorsApprove: true })
    await settle()
    expect(lastSent('p')).toContain('requestId 1')
    expect(lastSent('p')).toContain('pnpm test')
  })

  it('sends a request again when the turn that carried it failed unread', async () => {
    useSettings.getState().update({ coordinatorsApprove: true })
    await start([aThread('p')])
    const { id } = await createSub('p')
    ask(id)
    await settle()
    expect(lastSent('p')).toContain('requestId 1')
    await endTurn('p', 'failed')
    await runTurn('p', 'go on')
    expect(lastSent('p')).toContain('requestId 1')
    expect(lastSent('p').endsWith('go on')).toBe(true)
  })

  it('writes the decision into the sub-thread, and the first answer wins', async () => {
    await start([aThread('p', { title: 'Lead' })])
    const { id } = await createSub('p')
    ask(id)
    app.approve.mockResolvedValue({ type: 'answered', exact: 'pnpm test --all' })
    const args = { threadId: id, requestId: '1', decision: 'allow', reason: 'Runs the tests' }
    expect((await callTool('p', 'thread_approve', args)).isError).toBe(false)
    const notice = must(id).items.at(-1)
    expect(notice?.kind === 'notice' ? notice.text : '').toContain('Lead')
    expect(notice?.kind === 'notice' ? notice.text : '').toContain('pnpm test --all')
    expect(notice?.kind === 'notice' ? notice.text : '').toContain('Runs the tests')
    app.sessions.get(id)?.({ type: 'approvalResolved', requestId: '1', decision: 'once' })
    expect((await callTool('p', 'thread_approve', args)).text).toContain('You already allowed this')
    await answerApproval(id, '1', 'deny')
  })

  it('passes a refusal on and tells the agent when the user was first', async () => {
    await start([aThread('p')])
    const { id } = await createSub('p')
    ask(id)
    app.approve.mockResolvedValue({ type: 'refused', reason: 'The user has to answer it.' })
    const args = { threadId: id, requestId: '1', decision: 'allow', reason: 'x' }
    expect(await callTool('p', 'thread_approve', args)).toEqual({ text: 'The user has to answer it.', isError: true })
    app.sessions.get(id)?.({ type: 'approvalResolved', requestId: '1', decision: 'deny' })
    expect((await callTool('p', 'thread_approve', args)).text).toContain('The user already denied this')
  })
})

describe('stopping', () => {
  it('stops a sub-thread with its own sub-threads and does not start the parent for it', async () => {
    await start([aThread('p')])
    const { id } = await createSub('p')
    const below = await createSub(id, { title: 'Below' })
    expect((await callTool('p', 'thread_stop', { threadId: id })).text).toContain('and 1 of its own')
    await settle()
    expect(must(id).lastTurnStatus).toBe('stopped')
    expect(must(below.id).lastTurnStatus).toBe('stopped')
    expect(app.sent.filter((entry) => entry.threadId === 'p')).toEqual([])
    expect(app.sent.filter((entry) => entry.threadId === id)).toHaveLength(1)
  })

  it('asks before a parent goes, then stops its sub-threads or keeps them on their own', async () => {
    await start([aThread('p'), aSub('a'), aThread('q'), aSub('b', { parent: link({ threadId: 'q' }) })])
    await runTurn('a')
    await runTurn('b')
    expect(askAboutSubThreads('p', 'delete')).toBe(true)
    expect(useParentRemoval.getState().request).toEqual({ threadId: 'p', verb: 'delete' })
    removeParent({ threadId: 'p', verb: 'delete' }, false)
    removeParent({ threadId: 'q', verb: 'archive' }, true)
    await settle()
    expect(thread('p')).toBeUndefined()
    expect(must('a').lastTurnStatus).toBe('stopped')
    expect(must('q').archivedAt).not.toBeNull()
    expect(must('b').parent).toBeUndefined()
    expect(must('b').turnStartedAt).not.toBeNull()
    expect(askAboutSubThreads('q', 'delete')).toBe(false)
  })

  it('stops one that would go on by itself later, and asks about it when the parent goes', async () => {
    const limit = { hitAt: Date.now(), resetsAt: Date.now() + 3_600_000, resumeAt: Date.now() + 3_600_000 }
    const draft = { id: 'h', kind: 'handoff' as const, text: 'Go on', target: 'Codex', sendAt: Date.now() + 30_000 }
    await start([
      aThread('p'),
      aSub('a', { lastTurnStatus: 'failed', limit }),
      aSub('b', { lastTurnStatus: 'failed', items: [draft] })
    ])
    expect(askAboutSubThreads('p', 'delete')).toBe(true)
    for (const id of ['a', 'b']) {
      expect((await callTool('p', 'thread_stop', { threadId: id })).text).toContain('Stopped')
      expect(must(id).lastTurnStatus).toBe('stopped')
    }
    expect(must('a').limit?.resumeAt).toBeNull()
    expect(must('b').items).toMatchObject([{ kind: 'handoff', text: 'Go on', sendAt: null }])
    expect(askAboutSubThreads('p', 'delete')).toBe(false)
  })

  it('never starts a waiting sub-thread after its parent was deleted another way', async () => {
    useSettings.getState().update({ subThreadsMax: 1 })
    await start([aThread('p'), aSub('a'), waitingSub('b')])
    await settle()
    expect(must('b').turnStartedAt).not.toBeNull()
    useWorkspace.getState().addThread(waitingSub('c'))
    await settle()
    useWorkspace.getState().deleteThread('p')
    await settle()
    expect(must('b').lastTurnStatus).toBe('stopped')
    expect(must('c')).toMatchObject({ turnStartedAt: null, lastTurnStatus: 'stopped' })
    expect(app.sent.filter((entry) => entry.threadId === 'c')).toEqual([])
  })
})

describe('closing finished sub-threads', () => {
  it('settles one two minutes after its result arrived and ends its process', async () => {
    await start([aThread('p')])
    const { id } = await createSub('p')
    await endTurn(id)
    expect(must(id).parent?.unmerged).toBe(2)
    expect(useAutoClose.getState().closesAt[id]).toBeGreaterThan(Date.now())
    await vi.advanceTimersByTimeAsync(AUTO_CLOSE_MS - 5000)
    expect(must(id).settledAt).toBeNull()
    await vi.advanceTimersByTimeAsync(6000)
    expect(must(id).settledAt).not.toBeNull()
    expect(app.closed).toEqual([id])
  })

  it('keeps the worktree of one that closed by itself, whatever happens to settled worktrees', async () => {
    useSettings.getState().update({ worktreeWhenSettled: 'remove', worktreeSettledDays: 0 })
    const project = { id: 'x', name: 'x', path: '/x' } as unknown as Project
    const worktree = { base: 'main', branch: 'b', path: '/other', root: '/other' }
    await start([aThread('p', { projectId: project.id }), aThread('mine', { projectId: project.id, worktree })])
    useWorkspace.setState({ projects: [project] })
    const stopWatching = watchSettledWorktrees()
    const { id } = await createSub('p')
    await endTurn(id)
    await vi.advanceTimersByTimeAsync(AUTO_CLOSE_MS + 100)
    expect(must(id).settledAt).not.toBeNull()
    settleThread('mine', true)
    await settle()
    stopWatching()
    expect(app.cleaned).toEqual(['/other'])
    expect(must(id)).toMatchObject({ worktree: { path: '/wt' }, parent: { unmerged: 2 } })
    expect(must(id).autoClosedAt).toBe(must(id).settledAt)
  })

  it('counts from the moment the user leaves one that was open in front of them', async () => {
    await start([aThread('p')])
    const { id } = await createSub('p')
    const splits = useSplits.getState()
    useSplits.setState({ splits: [{ ...splits.splits[0], threadId: id }] as typeof splits.splits, focused: 0 })
    useWorkspace.setState({ viewingThreadId: id })
    await endTurn(id)
    await vi.advanceTimersByTimeAsync(AUTO_CLOSE_MS * 2)
    expect(must(id).settledAt).toBeNull()
    expect(useAutoClose.getState()).toMatchObject({ heldId: id, closesAt: {} })
    useWorkspace.setState({ viewingThreadId: null })
    expect(useAutoClose.getState().closesAt[id]).toBe(Date.now() + AUTO_CLOSE_MS)
    await vi.advanceTimersByTimeAsync(AUTO_CLOSE_MS + 100)
    expect(must(id).settledAt).not.toBeNull()
  })

  it('leaves them open when the setting is off', async () => {
    useSettings.getState().update({ subThreadsAutoClose: false })
    await start([aThread('p')])
    const { id } = await createSub('p')
    await endTurn(id)
    await vi.advanceTimersByTimeAsync(AUTO_CLOSE_MS * 2)
    expect(must(id).settledAt).toBeNull()
  })
})

it('hands work off only after the user agreed, to a thread that is nobody’s sub-thread', async () => {
  await start([aThread('p', { title: 'Lead' })])
  const calling = callTool('p', 'thread_handoff', { title: 'Docs', goal: 'Write docs', context: 'c', nextSteps: 'n' })
  await settle()
  expect(useWorkspace.getState().threads).toHaveLength(1)
  const item = must('p').items.find((entry): entry is ThreadHandoffItem => entry.kind === 'threadHandoff')
  await Promise.all([answerHandoff('p', item?.id ?? '', true), answerHandoff('p', item?.id ?? '', true)])
  expect((await calling).text).toContain('Handed off')
  await settle()
  const made = useWorkspace.getState().threads.filter((entry) => entry.id !== 'p')
  expect(made).toHaveLength(1)
  expect(made[0]?.parent).toBeUndefined()
  expect(made[0]?.items[0]).toMatchObject({ kind: 'user', from: { kind: 'handoff', title: 'Lead' } })
})
