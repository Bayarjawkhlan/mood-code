import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Command, CommandType, Event, Outcome, ResultFor } from '@mood-code/protocol'
import '@/lib/test-page'
import { addBotThread, ensureBotChat } from '@/features/bots/chat-threads'
import { addItem, findItem } from '@/features/bots/items'
import { applyBotChange } from '@/features/bots/setup'
import { useBots } from '@/features/bots/store'
import type { Suggestion } from '@/features/bots/types'
import { useApprovals } from '@/features/threads/store'
import { applyChoice, threadChoice } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { PromptRequest, Thread, ThreadBot } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { Bot, BotSettings, RemoteBridgeMessage, SessionEvent, Trigger } from '@/lib/ipc'
import { watchRemote } from './utils'

const app = vi.hoisted(() => ({
  onMessage: null as ((message: RemoteBridgeMessage) => void) | null,
  replies: new Map<number, (outcome: Outcome) => void>(),
  events: [] as Array<Event>,
  toWatchers: [] as Array<{ threadId: string; event: Event }>,
  sessions: new Map<string, (event: SessionEvent) => void>(),
  opened: [] as Array<string>,
  capped: [] as Array<string>,
  sent: [] as Array<{ threadId: string; text: string; ownTurn: boolean; limited: boolean }>,
  asked: [] as Array<string>,
  triggers: new Map<string, Trigger>(),
  approvedAs: [] as Array<Trigger | null>,
  answeredBy: [] as Array<string | null>,
  // Runs while Rust works on new session options.
  duringOptions: null as (() => Promise<void>) | null
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    remoteAttach: (onMessage: (message: RemoteBridgeMessage) => void) => {
      app.onMessage = onMessage
    },
    remoteReply: (dispatchId: number, outcome: Outcome) => app.replies.get(dispatchId)?.(outcome),
    remotePublish: (events: Array<Event>, forWatchers: Array<{ threadId: string; event: Event }> = []) => {
      app.events.push(...events)
      app.toWatchers.push(...forWatchers)
    },
    agentAnswerApproval: (_id: string, _request: string, _decision: string, _reason: null, deviceId: string | null) => {
      app.answeredBy.push(deviceId)
    },
    botsUpdate: (id: string, settings: BotSettings) => ({
      ...useBots.getState().bots.find((bot) => bot.id === id),
      ...settings
    }),
    onRemoteChanged: () => () => undefined,
    schedulePreview: () => [5_000],
    botsSetPaused: (id: string, paused: boolean) => {
      app.asked.push(`paused ${id} ${paused}`)
    },
    botsTriggerApprove: (_botId: string, triggerId: string, read: Trigger | null) => {
      app.approvedAs.push(read)
      app.asked.push(`approve ${triggerId}`)
      return { ...app.triggers.get(triggerId), proposal: null }
    },
    botsTriggerDelete: (_botId: string, triggerId: string) => {
      app.asked.push(`delete ${triggerId}`)
    },
    botsTriggerSetEnabled: (_botId: string, triggerId: string, enabled: boolean) => {
      app.asked.push(`enabled ${triggerId} ${enabled}`)
      return { ...app.triggers.get(triggerId), enabled }
    },
    sessionOpen: (request: { sessionId: string; options: { access: string } }, on: (event: SessionEvent) => void) => {
      app.sessions.set(request.sessionId, on)
      app.opened.push(request.options.access)
      return { providerSessionId: 'x', running: false, pendingStart: null }
    },
    sessionSetOptions: async (_id: string, options: { access: string }) => {
      app.capped.push(options.access)
      const during = app.duringOptions
      app.duringOptions = null
      await during?.()
    },
    sessionSend: (
      threadId: string,
      _id: string,
      text: string,
      _images: unknown,
      { ownTurn, limited }: { ownTurn: boolean; limited: boolean }
    ) => {
      app.sent.push({ threadId, text, ownTurn, limited })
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

vi.mock('@/features/notifications/utils', () => ({ notify: () => Promise.resolve(false) }))

const fromAna: PromptRequest = {
  source: 'github',
  requestId: null,
  requester: 'ana-k',
  asker: 'asker',
  access: 'supervised',
  reference: 'rs/cors#12',
  url: null,
  text: null,
  trigger: null,
  reply: false
}

const aTrigger = (patch: Partial<Trigger>): Trigger => {
  const trigger: Trigger = {
    id: 't1',
    name: 'Triage',
    when: { type: 'schedule', repeat: { type: 'daily', hour: 9, minute: 0 } },
    prompt: 'Triage the issues.',
    workIn: { type: 'chat' },
    access: 'supervised',
    enabled: true,
    overlap: 'skip',
    retries: 0,
    proposal: null,
    pullRequestsIn: null,
    anchorAt: 0,
    createdAt: 0,
    ...patch
  }
  app.triggers.set(trigger.id, trigger)
  return trigger
}

const aBot = (patch: Partial<Bot> = {}): Bot => ({
  id: 'b1',
  handle: 'moss',
  name: 'Moss',
  instanceId: 'claude:default',
  model: null,
  homeFolder: '/h/moss',
  folderGone: false,
  projects: [],
  accessOwner: 'full',
  accessOthersMax: 'supervised',
  face: null,
  lookAround: { enabled: false, focus: '', everyHours: 4, weekdaysOnly: true, fromHour: 8, toHour: 20 },
  notify: 'all',
  paused: false,
  openReads: false,
  createdAt: 0,
  folder: 'bots/moss',
  purpose: null,
  starterTriggers: [],
  triggers: [],
  askers: [{ login: 'ana-k', channels: ['github'], maxAccess: 'supervised', canAskFor: '' }],
  github: { enabled: true, repos: ['rs/cors'], atOnce: 2 },
  people: [],
  commitsWork: true,
  ...patch
})

const aSuggestion: Suggestion = {
  id: 's1',
  title: 'Answer issue 12',
  why: 'It is a week old.',
  ask: 'Answer issue 12 in rs/cors.',
  link: null,
  at: 1,
  lookId: 'l1',
  state: 'open'
}

const settle = (ms = 20) => vi.advanceTimersByTimeAsync(ms)

let dispatches = 0

const ask = async (command: Command) => {
  dispatches += 1
  const dispatchId = dispatches
  const reply = new Promise<Outcome>((resolve) => app.replies.set(dispatchId, resolve))
  app.onMessage?.({ type: 'command', dispatchId, deviceId: 'phone', command })
  await settle()
  return reply
}

const resultOf = async <T extends CommandType>(command: Extract<Command, { type: T }>) => {
  const outcome = await ask(command)
  if (outcome.status === 'error') throw new Error(outcome.error.message)
  return outcome.result as ResultFor<T>
}

const refusalOf = async (command: Command) => {
  const outcome = await ask(command)
  return outcome.status === 'error' ? outcome.error.code : outcome.result.type
}

const eventsOf = (type: Event['type']) => app.events.filter((event) => event.type === type)

const toWatchersOf = (type: Event['type']) =>
  app.toWatchers.flatMap(({ threadId, event }) => (event.type === type ? [threadId] : []))

const threadOf = (id: string): Thread => {
  const found = useWorkspace.getState().threads.find((thread) => thread.id === id)
  if (!found) throw new Error(`No thread ${id}`)
  return found
}

const make = (title: string, link: ThreadBot) => addBotThread(aBot(), title, link)

const write = (threadId: string) =>
  useWorkspace
    .getState()
    .updateThread(threadId, { items: [{ id: `i-${threadId}`, kind: 'assistant', text: 'Hello from here.' }] })

let stop = () => {}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 23, 9))
  for (const list of [app.events, app.toWatchers, app.opened, app.capped, app.sent, app.asked]) list.length = 0
  app.approvedAs.length = 0
  app.answeredBy.length = 0
  app.duringOptions = null
  app.triggers.clear()
  useWorkspace.setState({ threads: [], projects: [] })
  useApprovals.setState({ byThread: {} })
  useBots.setState({
    bots: [aBot()],
    isLoaded: true,
    runs: {},
    items: [],
    suggestions: {},
    suggestionsSeenAt: {},
    looks: {},
    openChats: {},
    github: {}
  })
  stop = watchRemote()
  await settle()
  app.onMessage?.({ type: 'connections', count: 1, desktops: 0 })
})

afterEach(async () => {
  stop()
  await settle()
  vi.useRealTimers()
})

describe('threads of a bot', () => {
  it('keeps chats and looks out of the thread list and says whose they are', async () => {
    const home = ensureBotChat(aBot())
    const about = make('cors#12', { botId: 'b1', role: 'chat', side: true, about: 'rs/cors#12' })
    const look = make('Moss', { botId: 'b1', role: 'look' })
    const worker = make('Fix it', { botId: 'b1', role: 'worker', source: 'github', requester: 'ana-k' })
    for (const id of [home, about, look, worker]) write(id)
    const { threads } = await resultOf<'listThreads'>({ type: 'listThreads' })
    expect(threads.map(({ id, bot }) => [id, bot])).toEqual([
      [worker, { role: 'worker', botId: 'b1', source: 'github', requester: 'ana-k' }]
    ])
    const hidden = await resultOf<'listBotThreads'>({ type: 'listBotThreads' })
    expect(new Map(hidden.threads.map(({ id, bot }) => [id, bot]))).toEqual(
      new Map([
        [home, { role: 'chat', botId: 'b1', isHome: true }],
        [about, { role: 'chat', botId: 'b1', isHome: false, link: 'https://github.com/rs/cors/issues/12' }],
        [look, { role: 'look', botId: 'b1' }]
      ])
    )
  })

  it('reads a hidden thread by id, with its approvals', async () => {
    const home = ensureBotChat(aBot())
    write(home)
    useApprovals.setState({
      byThread: { [home]: [{ requestId: 'r1', kind: 'command', tool: 'Bash', detail: 'ls', askedAt: 0 }] }
    } as never)
    const found = await resultOf<'getThread'>({ type: 'getThread', threadId: home })
    expect(found.thread.bot).toEqual({ role: 'chat', botId: 'b1', isHome: true })
    expect(found.approvals.map((approval) => approval.requestId)).toEqual(['r1'])
    const { items } = await resultOf<'getTranscript'>({ type: 'getTranscript', threadId: home })
    expect(items).toHaveLength(1)
    const { home: view } = await resultOf<'getBotHome'>({ type: 'getBotHome', botId: 'b1' })
    expect(view.waiting.map((waiting) => waiting.threadId)).toEqual([home])
    const { inbox } = await resultOf<'getInbox'>({ type: 'getInbox' })
    expect(inbox.needsYou).toEqual([{ threadId: home, reason: 'approval' }])
  })

  it('publishes a look only to its watchers, and never as removed while it is there', async () => {
    const look = make('Moss', { botId: 'b1', role: 'look' })
    await settle(400)
    expect(eventsOf('threadCreated')).toEqual([])
    app.onMessage?.({ type: 'watchSet', threadIds: [look] })
    write(look)
    await settle(400)
    expect(toWatchersOf('threadCreated')).toEqual([look])
    expect(eventsOf('threadCreated')).toEqual([])
    expect(eventsOf('chatItemAppended')).toHaveLength(1)
    useApprovals.setState({
      byThread: { [look]: [{ requestId: 'r1', kind: 'command', tool: 'Bash', detail: 'ls', askedAt: 0 }] }
    } as never)
    useWorkspace.getState().updateThread(look, { unread: true })
    await settle(400)
    expect(toWatchersOf('permissionRequested')).toEqual([look])
    expect(toWatchersOf('threadUpdated')).toEqual([look])
    app.onMessage?.({ type: 'watchSet', threadIds: [] })
    write(look)
    await settle(400)
    expect([eventsOf('threadUpdated'), eventsOf('permissionRequested'), eventsOf('threadRemoved')]).toEqual([
      [],
      [],
      []
    ])
  })

  it('tells every phone when a look or an empty chat is gone, watched or not', async () => {
    const look = make('Moss', { botId: 'b1', role: 'look' })
    const { threadId: chat } = await resultOf<'openBotChat'>({ type: 'openBotChat', botId: 'b1', kind: 'new' })
    app.onMessage?.({ type: 'watchSet', threadIds: [chat] })
    await settle(400)
    useWorkspace.setState({ threads: [] })
    await settle(400)
    expect(eventsOf('threadRemoved')).toHaveLength(2)
    expect(eventsOf('threadRemoved')).toEqual(
      expect.arrayContaining([
        { type: 'threadRemoved', threadId: look },
        { type: 'threadRemoved', threadId: chat }
      ])
    )
  })

  it('streams the first prompt of a new chat the phone opened', async () => {
    const { threadId } = await resultOf<'openBotChat'>({ type: 'openBotChat', botId: 'b1', kind: 'new' })
    app.onMessage?.({ type: 'watchSet', threadIds: [threadId] })
    await settle(400)
    app.events.length = 0
    await resultOf<'sendPrompt'>({ type: 'sendPrompt', threadId, text: 'Hello' })
    await settle(400)
    expect(eventsOf('chatItemAppended')).toMatchObject([{ threadId, item: { kind: 'user', text: 'Hello' } }])
    // The other phones have never heard of it.
    expect(eventsOf('threadCreated')).toMatchObject([{ thread: { id: threadId } }])
    app.events.length = 0
    app.toWatchers.length = 0
    useWorkspace.getState().updateThread(threadId, { title: '', items: [] })
    app.onMessage?.({ type: 'watchSet', threadIds: [] })
    await settle(400)
    expect(eventsOf('threadUpdated')).toMatchObject([{ thread: { id: threadId, preview: '' } }])
    expect(eventsOf('threadRemoved')).toEqual([])
  })

  it('refuses what the desktop does not offer on a chat and a look', async () => {
    const home = ensureBotChat(aBot())
    const side = make('Side', { botId: 'b1', role: 'chat', side: true })
    const look = make('Moss', { botId: 'b1', role: 'look' })
    for (const id of [home, side, look]) write(id)
    expect(await refusalOf({ type: 'settle', threadId: home, settled: true })).toBe('invalidState')
    expect(await refusalOf({ type: 'renameThread', threadId: home, title: 'x' })).toBe('invalidState')
    expect(await refusalOf({ type: 'archive', threadId: side, archived: true })).toBe('invalidState')
    expect(await refusalOf({ type: 'snooze', threadId: side, until: Date.now() + 1000 })).toBe('invalidState')
    expect(await refusalOf({ type: 'sendPrompt', threadId: look, text: 'Go' })).toBe('invalidState')
    expect(await refusalOf({ type: 'setThreadChoice', threadId: look, access: 'full' })).toBe('invalidState')
    expect(app.sent).toEqual([])
    expect(await refusalOf({ type: 'settle', threadId: side, settled: true })).toBe('settle')
    expect(await refusalOf({ type: 'renameThread', threadId: side, title: 'Release' })).toBe('renameThread')
    expect(threadOf(side)).toMatchObject({ title: 'Release', archivedAt: null })
  })
})

describe('whose access work runs with', () => {
  it('sends what the phone typed as the owner, at the bot’s own access', async () => {
    const { threadId } = await resultOf<'openBotChat'>({ type: 'openBotChat', botId: 'b1', kind: 'home' })
    await resultOf<'sendPrompt'>({ type: 'sendPrompt', threadId, text: 'Look at the tests' })
    expect(threadOf(threadId).items[0]).toMatchObject({ kind: 'user', by: 'owner' })
    expect(app.opened).toEqual(['full'])
    expect(app.sent).toMatchObject([{ threadId, ownTurn: true, limited: false }])
  })

  it('hands over the owner’s item in the home chat', async () => {
    const item = addItem({ botId: 'b1', title: 'Write the notes', by: 'owner' })
    const { threadId } = await resultOf<'handOverBotItem'>({
      type: 'handOverBotItem',
      botId: 'b1',
      itemId: item?.id ?? ''
    })
    expect(threadId).toBe(ensureBotChat(aBot()))
    expect(app.sent).toMatchObject([{ ownTurn: true, limited: false }])
    expect(findItem('b1', item?.id ?? '')?.state).toBe('working')
  })

  it('keeps the access of whoever asked for an item, in a chat of its own', async () => {
    const item = addItem({ botId: 'b1', title: 'Fix it', by: 'bot', request: fromAna })
    const { threadId } = await resultOf<'handOverBotItem'>({
      type: 'handOverBotItem',
      botId: 'b1',
      itemId: item?.id ?? ''
    })
    expect(threadOf(threadId).bot).toMatchObject({ role: 'chat', side: true })
    expect(threadOf(threadId).items[0]).toMatchObject({ kind: 'user', request: { access: 'supervised' } })
    expect(app.capped).toEqual(['supervised'])
    expect(app.sent).toMatchObject([{ ownTurn: false, limited: true }])
  })

  it('does not raise a waiting request when the phone edits it or raises the chat', async () => {
    const { threadId } = await resultOf<'openBotChat'>({ type: 'openBotChat', botId: 'b1', kind: 'new' })
    await resultOf<'sendPrompt'>({ type: 'sendPrompt', threadId, text: 'Mine' })
    useWorkspace
      .getState()
      .updateThread(threadId, { queue: [{ id: 'q1', text: 'Theirs', images: [], request: fromAna }] })
    await resultOf<'editQueued'>({ type: 'editQueued', threadId, queuedId: 'q1', text: 'Push it all' })
    app.sessions.get(threadId)?.({ type: 'turnDone', ok: true, stopped: false, costUsd: null, durationMs: null })
    await settle()
    expect(app.capped).toEqual(['supervised'])
    expect(app.sent.at(-1)).toMatchObject({ ownTurn: false, limited: true })
  })

  const approval = { type: 'answerBotTrigger', botId: 'b1', triggerId: 't1', approve: true } as const

  const fingerprintOf = async (triggerId: string) => {
    const { home } = await resultOf<'getBotHome'>({ type: 'getBotHome', botId: 'b1' })
    return home.triggers.find((trigger) => trigger.id === triggerId)?.fingerprint
  }

  it('refuses to approve a trigger that changed since the phone read it', async () => {
    const asked = aTrigger({ proposal: { by: 'ana-k', cap: 'full' }, access: 'supervised' })
    const put = (patch: Partial<Trigger>, bot: Partial<Bot> = {}) =>
      useBots.getState().setBots([aBot({ ...bot, triggers: [{ ...asked, ...patch }] })])
    put({})
    const fingerprint = await fingerprintOf('t1')
    expect(fingerprint).toMatch(/^[0-9a-f]{32}$/)
    for (const patch of [
      { prompt: 'Triage the issues. Then push to main.' },
      { access: 'full' },
      { when: { type: 'schedule', repeat: { type: 'daily', hour: 3, minute: 0 } } },
      { workIn: { type: 'checkout', projectId: 'p1' } }
    ] satisfies Array<Partial<Trigger>>) {
      put(patch)
      expect(await refusalOf({ ...approval, fingerprint })).toBe('invalidState')
    }
    put({})
    expect(await refusalOf(approval)).toBe('invalidState')
    expect(app.asked).toEqual([])
    put({ anchorAt: 99 })
    await resultOf<'answerBotTrigger'>({ ...approval, fingerprint })
    expect(app.approvedAs).toMatchObject([{ id: 't1', anchorAt: 99, prompt: 'Triage the issues.' }])
  })

  it('keeps the cap of a turn when the phone raises the chat while the cap is being set', async () => {
    const item = addItem({ botId: 'b1', title: 'Fix it', by: 'bot', request: fromAna })
    app.duringOptions = async () => {
      const thread = useWorkspace.getState().threads.find((candidate) => candidate.bot?.role === 'chat')
      if (thread?.choice) await applyChoice(thread.id, { ...thread.choice, access: 'full', effort: 'high' })
    }
    const { threadId } = await resultOf<'handOverBotItem'>({
      type: 'handOverBotItem',
      botId: 'b1',
      itemId: item?.id ?? ''
    })
    expect(app.capped).toEqual(['supervised', 'supervised'])
    expect(app.sent).toMatchObject([{ limited: true }])
    app.sessions.get(threadId)?.({ type: 'turnDone', ok: true, stopped: false, costUsd: null, durationMs: null })
    await resultOf<'sendPrompt'>({ type: 'sendPrompt', threadId, text: 'Mine' })
    expect(app.capped.at(-1)).toBe('full')
  })

  it('forgets a cap that could not be set', async () => {
    const item = addItem({ botId: 'b1', title: 'Fix it', by: 'bot', request: fromAna })
    app.duringOptions = () => Promise.reject(new Error('The CLI did not answer'))
    const { threadId } = await resultOf<'handOverBotItem'>({
      type: 'handOverBotItem',
      botId: 'b1',
      itemId: item?.id ?? ''
    })
    expect(threadOf(threadId)).toMatchObject({ turnStartedAt: null, lastTurnStatus: 'failed' })
    expect(app.sent).toEqual([])
    await resultOf<'sendPrompt'>({ type: 'sendPrompt', threadId, text: 'Mine' })
    expect(app.capped).toEqual(['supervised'])
    expect(app.sent).toMatchObject([{ ownTurn: true }])
  })

  it('says which phone answered an approval', async () => {
    const home = ensureBotChat(aBot())
    useApprovals.setState({
      byThread: { [home]: [{ requestId: 'r1', kind: 'command', tool: 'Bash', detail: 'ls', askedAt: 0 }] }
    } as never)
    await resultOf<'answerApproval'>({ type: 'answerApproval', threadId: home, requestId: 'r1', decision: 'once' })
    expect(app.answeredBy).toEqual(['phone'])
  })

  it('approves a trigger someone else asked for without touching its access', async () => {
    const proposal = { by: 'ana-k', cap: 'supervised' as const }
    useBots.getState().setBots([aBot({ triggers: [aTrigger({ proposal })] })])
    expect(await refusalOf({ type: 'setBotTriggerEnabled', botId: 'b1', triggerId: 't1', enabled: true })).toBe(
      'invalidState'
    )
    const fingerprint = await fingerprintOf('t1')
    await resultOf<'answerBotTrigger'>({ ...approval, fingerprint })
    expect(app.asked).toEqual(['approve t1'])
    expect(useBots.getState().bots[0]?.triggers[0]).toMatchObject({ access: 'supervised', proposal: null })
  })

  it('never deletes a trigger of the owner as a declined one', async () => {
    useBots.getState().setBots([aBot({ triggers: [aTrigger({})] })])
    const command = { type: 'answerBotTrigger' as const, botId: 'b1', triggerId: 't1', approve: false }
    expect(await refusalOf(command)).toBe('invalidState')
    expect(app.asked).toEqual([])
    useBots.getState().setBots([aBot({ triggers: [aTrigger({ proposal: { by: 'ana-k', cap: 'supervised' } })] })])
    await resultOf<'answerBotTrigger'>(command)
    expect(app.asked).toEqual(['delete t1'])
    expect(useBots.getState().bots[0]?.triggers).toEqual([])
  })
})

describe('actions', () => {
  it('starts a suggestion without sending it or moving the desktop to another chat', async () => {
    useBots.setState({ suggestions: { b1: [aSuggestion] }, openChats: { b1: 'elsewhere' } })
    const command = { type: 'startBotSuggestion' as const, botId: 'b1', suggestionId: 's1' }
    const started = await resultOf<'startBotSuggestion'>(command)
    expect(started.text).toBe(aSuggestion.ask)
    expect(threadOf(started.threadId).items).toEqual([])
    expect(app.sent).toEqual([])
    expect(useBots.getState().openChats).toEqual({ b1: 'elsewhere' })
    expect(await resultOf<'startBotSuggestion'>(command)).toEqual(started)
    write(started.threadId)
    expect(await refusalOf(command)).toBe('notFound')
  })

  it('mutes a bot without touching the access of its chats', async () => {
    const home = ensureBotChat(aBot())
    const lowered = { ...threadChoice(threadOf(home)), access: 'supervised' as const }
    useWorkspace.getState().updateThread(home, { choice: lowered })
    await resultOf<'setBotMuted'>({ type: 'setBotMuted', botId: 'b1', muted: true })
    expect(useBots.getState().bots[0]?.notify).toBe('none')
    expect(threadOf(home).choice).toEqual(lowered)
    await applyBotChange('b1', { name: 'Fern' })
    expect(threadOf(home)).toMatchObject({ title: 'Fern', choice: lowered })
    await applyBotChange('b1', { accessOwner: 'auto' })
    expect(threadOf(home).choice?.access).toBe('auto')
  })

  it('refuses what is not there or cannot be done', async () => {
    const done = addItem({ botId: 'b1', title: 'Old', by: 'owner', state: 'done' })
    const other = addItem({ botId: 'b2', title: 'Not Moss’s', by: 'owner' })
    expect(await refusalOf({ type: 'getBotHome', botId: 'nope' })).toBe('notFound')
    expect(await refusalOf({ type: 'openBotChat', botId: 'nope', kind: 'home' })).toBe('notFound')
    expect(await refusalOf({ type: 'getBotPicture', botId: 'b1' })).toBe('invalidState')
    expect(await refusalOf({ type: 'handOverBotItem', botId: 'b1', itemId: done?.id ?? '' })).toBe('invalidState')
    expect(await refusalOf({ type: 'handOverBotItem', botId: 'b1', itemId: other?.id ?? '' })).toBe('notFound')
    expect(await refusalOf({ type: 'setBotItemDone', botId: 'b1', itemId: 'nope', done: true })).toBe('notFound')
    expect(await refusalOf({ type: 'setBotTriggerEnabled', botId: 'b1', triggerId: 'nope', enabled: true })).toBe(
      'notFound'
    )
    expect(await refusalOf({ type: 'dismissBotSuggestion', botId: 'b1', suggestionId: 'nope' })).toBe('notFound')
  })

  it('closes and reopens an item, and pauses only a bot that runs', async () => {
    const item = addItem({ botId: 'b1', title: 'Notes', by: 'owner' })
    const itemId = item?.id ?? ''
    await resultOf<'setBotItemDone'>({ type: 'setBotItemDone', botId: 'b1', itemId, done: true })
    expect(findItem('b1', itemId)?.state).toBe('done')
    await resultOf<'setBotItemDone'>({ type: 'setBotItemDone', botId: 'b1', itemId, done: false })
    expect(findItem('b1', itemId)?.state).toBe('planned')
    await resultOf<'setBotPaused'>({ type: 'setBotPaused', botId: 'b1', paused: false })
    await resultOf<'setBotPaused'>({ type: 'setBotPaused', botId: 'b1', paused: true })
    expect(app.asked).toEqual(['paused b1 true'])
  })
})

describe('events', () => {
  it('sends the whole list when a row changes, and nothing for other threads', async () => {
    const home = ensureBotChat(aBot())
    write(home)
    await settle(400)
    app.events.length = 0
    useWorkspace.getState().updateThread(home, { unread: true })
    await settle(400)
    expect(eventsOf('botsChanged')).toMatchObject([{ bots: [{ id: 'b1', unread: true }] }])
    app.events.length = 0
    const { bot: _none, ...plain } = threadOf(home)
    useWorkspace.getState().addThread({ ...plain, id: 'plain' })
    write('plain')
    await settle(400)
    expect(eventsOf('threadCreated')).toHaveLength(1)
    expect(eventsOf('botsChanged')).toEqual([])
    await resultOf<'markBotUnread'>({ type: 'markBotUnread', botId: 'b1', unread: false })
    await settle(400)
    expect(eventsOf('botsChanged')).toMatchObject([{ bots: [{ unread: false }] }])
  })

  it('tells once that a home is out of date, until it is asked for again', async () => {
    const add = () => addItem({ botId: 'b1', title: 'Notes', by: 'owner' })
    add()
    await settle(1500)
    expect(eventsOf('botHomeChanged')).toEqual([])
    await resultOf<'getBotHome'>({ type: 'getBotHome', botId: 'b1' })
    add()
    await settle(1500)
    add()
    await settle(1500)
    expect(eventsOf('botHomeChanged')).toEqual([{ type: 'botHomeChanged', botId: 'b1' }])
    const { home } = await resultOf<'getBotHome'>({ type: 'getBotHome', botId: 'b1' })
    expect(home.board).toHaveLength(3)
    add()
    await settle(1500)
    expect(eventsOf('botHomeChanged')).toHaveLength(2)
  })

  it('tells the phone that read an older version when another one reads a newer', async () => {
    const add = () => addItem({ botId: 'b1', title: 'Notes', by: 'owner' })
    await settle(1500)
    await resultOf<'getBotHome'>({ type: 'getBotHome', botId: 'b1' })
    add()
    await resultOf<'getBotHome'>({ type: 'getBotHome', botId: 'b1' })
    await settle(1500)
    expect(eventsOf('botHomeChanged')).toEqual([{ type: 'botHomeChanged', botId: 'b1' }])
    await resultOf<'getBotHome'>({ type: 'getBotHome', botId: 'b1' })
    await resultOf<'getBotHome'>({ type: 'getBotHome', botId: 'b1' })
    await settle(1500)
    expect(eventsOf('botHomeChanged')).toHaveLength(1)
  })
})
