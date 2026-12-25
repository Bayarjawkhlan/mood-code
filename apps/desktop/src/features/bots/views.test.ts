import { describe, expect, it } from 'vitest'
import type { ChatItem, Thread, ThreadBot, UserItem } from '@/features/workspace/types'
import type { Bot, GithubRequest, Trigger } from '@/lib/ipc'
import { lowerAccess } from './caps'
import { homeChatOf, workersOf } from './chats'
import type { TriggerRun } from './types'
import {
  botThreadIds,
  chatFilterOf,
  chatRunState,
  isBlocking,
  isGithubLogin,
  leftChannels,
  needsYouCount,
  noteOfWork,
  pickBotProject,
  promptRequestOf,
  repeatText,
  repliesDue,
  repoFromInput,
  runRequestOf,
  splitReply,
  triggerAfter,
  triggerEntries,
  triggerPrompt,
  turnReply
} from './views'

const thread = (id: string, bot: ThreadBot | undefined, patch: Partial<Thread> = {}) =>
  ({ id, bot, archivedAt: null, turnStartedAt: null, lastTurnEndedAt: null, updatedAt: 0, ...patch }) as Thread

const worker = (botId: string): ThreadBot => ({ botId, role: 'worker', source: 'chat', requester: null })

describe('bot threads', () => {
  const threads = [
    thread('archived-chat', { botId: 'b1', role: 'chat' }, { archivedAt: 2 }),
    thread('side', { botId: 'b1', role: 'chat', side: true }),
    thread('chat', { botId: 'b1', role: 'chat' }),
    thread('old', worker('b1'), { updatedAt: 1 }),
    thread('new', worker('b1'), { updatedAt: 5 }),
    thread('gone', worker('b1'), { archivedAt: 3 }),
    thread('other', worker('b2')),
    thread('plain', undefined)
  ]

  it('finds the home chat and the live workers, newest first', () => {
    expect(homeChatOf(threads, 'b1')?.id).toBe('chat')
    expect(homeChatOf(threads, 'b3')).toBeNull()
    expect(workersOf(threads, 'b1').map((item) => item.id)).toEqual(['new', 'old'])
    expect(botThreadIds(threads, 'b1')).toEqual(['archived-chat', 'side', 'chat', 'old', 'new', 'gone'])
  })

  it('counts approvals and questions across the bot threads', () => {
    expect(needsYouCount(['chat', 'new'], { chat: [1, 2], other: [1] }, { new: [1] })).toBe(3)
    expect(needsYouCount([], {}, {})).toBe(0)
  })
})

describe('pickBotProject', () => {
  const cors = { id: 'p1', name: 'cors', path: '/w/cors' }
  const signer = { id: 'p2', name: 'itsdangerous', path: '/w/its' }
  const bot = { name: 'Moss', projects: [cors, signer] }
  const known = [cors, signer]

  it('picks by name or id', () => {
    expect(pickBotProject(bot, known, 'CORS')).toEqual({ project: cors })
    expect(pickBotProject(bot, known, 'p2')).toEqual({ project: signer })
  })

  it('takes the only project when none is named', () => {
    expect(pickBotProject({ name: 'Moss', projects: [cors] }, known, null)).toEqual({ project: cors })
  })

  it('refuses unknown, ambiguous and removed projects', () => {
    expect(pickBotProject(bot, known, null)).toHaveProperty('refusal')
    expect(pickBotProject(bot, known, 'flask')).toHaveProperty('refusal')
    expect(pickBotProject(bot, [], 'cors')).toHaveProperty('refusal')
  })
})

const trigger = (patch: Partial<Trigger> = {}): Trigger => ({
  id: 't1',
  name: 'Weekday triage',
  when: { type: 'schedule', repeat: { type: 'weekdays', hour: 9, minute: 0 } },
  prompt: 'Triage.',
  workIn: { type: 'chat' },
  access: 'auto',
  enabled: true,
  overlap: 'skip',
  retries: 0,
  proposal: null,
  pullRequestsIn: null,
  anchorAt: 100,
  createdAt: 100,
  ...patch
})

const run = (patch: Partial<TriggerRun> = {}): TriggerRun => ({
  id: 'r1',
  botId: 'b1',
  triggerId: 't1',
  threadId: 'chat',
  dueAt: 0,
  startedAt: 500,
  endedAt: null,
  status: 'running',
  late: false,
  reason: null,
  kind: 'schedule',
  request: null,
  requestId: null,
  detail: null,
  url: null,
  failedTries: 0,
  retryAt: null,
  isStuck: false,
  costUsd: null,
  tokens: null,
  ...patch
})

describe('channels the app has left', () => {
  const inSlack = (names: Array<string>, enabled = true): Pick<Trigger, 'when' | 'enabled'> => ({
    enabled,
    when: { type: 'slack', channels: names.map((name) => ({ id: `C-${name}`, name })) }
  })

  it('are named once and only for triggers that are on', () => {
    const triggers = [inSlack(['eng', 'ops']), inSlack(['eng']), inSlack(['web'], false)]
    expect(leftChannels(triggers, ['C-eng', 'C-web'])).toBe('#eng')
    expect(leftChannels(triggers, undefined)).toBe('')
  })
})

describe('trigger entries', () => {
  const bot = { id: 'b1', paused: false, triggers: [trigger()] } as Bot

  it('count from the latest run', () => {
    expect(triggerAfter(trigger(), [])).toBe(100)
    expect(triggerAfter(trigger(), [run({ startedAt: 50 }), run({ startedAt: 900 })])).toBe(900)
    expect(triggerEntries([bot], { t1: [run()] })).toEqual([
      {
        id: 'b1',
        enabled: true,
        missed: { type: 'run' },
        times: [{ id: 't1', when: { type: 'schedule', repeat: { type: 'weekdays', hour: 9, minute: 0 } }, after: 500 }]
      }
    ])
  })

  it('turn off with the trigger or a paused bot, and skip event triggers', () => {
    const paused = { ...bot, paused: true }
    expect(triggerEntries([paused], {})[0]?.enabled).toBe(false)
    expect(triggerEntries([{ ...bot, triggers: [trigger({ enabled: false })] }], {})).toEqual([])
    const github = trigger({ when: { type: 'github', event: 'ciFailed', repos: [], filters: [] } })
    expect(triggerEntries([{ ...bot, triggers: [github] }], {})).toEqual([])
  })

  it('leave out a trigger someone else asked for until the owner approves it', () => {
    const asked = trigger({ proposal: { by: 'ana-k', cap: 'supervised' } })
    expect(triggerEntries([{ ...bot, triggers: [asked] }], {})).toEqual([])
  })
})

describe('lowerAccess', () => {
  it('takes the lower level', () => {
    expect(lowerAccess('auto', 'supervised')).toBe('supervised')
    expect(lowerAccess('autoEdits', 'full')).toBe('autoEdits')
  })
})

describe('repeatText', () => {
  it('describes repeats in English for the agent', () => {
    expect(repeatText({ type: 'weekdays', hour: 9, minute: 5 })).toBe('every weekday at 09:05')
    expect(repeatText({ type: 'weekly', weekdays: [5], hour: 17, minute: 0 })).toBe('every Friday at 17:00')
  })
})

describe('triggerPrompt', () => {
  it('names the trigger and the occasion on the first line', () => {
    expect(triggerPrompt('Triage', { kind: 'scheduled', due: 'Dec 14, 9:00 AM', late: false }, 'Go.')).toBe(
      '[Trigger "Triage" · scheduled for Dec 14, 9:00 AM]\n\nGo.'
    )
    expect(triggerPrompt('Triage', { kind: 'scheduled', due: 'x', late: true }, 'Go.')).toContain('running late')
    expect(triggerPrompt('Triage', { kind: 'test' }, 'Go.')).toContain('a test run')
  })
})

describe('runs', () => {
  const prompt = (runId: string, patch: Partial<UserItem> = {}): UserItem => ({
    id: `p-${runId}`,
    kind: 'user',
    text: 'Triage.',
    images: [],
    messageId: null,
    fileSnapshot: { kind: 'none' },
    request: runRequestOf(trigger(), run({ id: runId })),
    ...patch
  })
  const idle = { turnStartedAt: null, queue: [], lastTurnStatus: 'done' as const }
  const turn = { durationMs: 1, status: 'done' as const, costUsd: 0.2, tokens: 90 }

  it('work with the access of the trigger at a time that was due', () => {
    expect(runRequestOf(trigger({ access: 'supervised' }), run())).toMatchObject({
      access: 'supervised',
      source: 'trigger',
      trigger: 'Weekday triage',
      runId: 'r1'
    })
  })

  it('end with their own turn, not with the next one in the chat', () => {
    expect(chatRunState({ ...idle, turnStartedAt: 5, items: [prompt('r1')] }, 'r1')).toEqual({ state: 'going' })
    const queued = {
      id: 'q',
      text: 'x',
      images: [],
      request: runRequestOf(
        { name: 'Weekday triage', access: 'auto', pullRequestsIn: null },
        { id: 'r1', request: null }
      )
    }
    expect(chatRunState({ ...idle, items: [], queue: [queued] }, 'r1')).toEqual({ state: 'going' })
    const next = { ...idle, turnStartedAt: 9, items: [prompt('r1', { turn }), prompt('r2')] }
    expect(chatRunState(next, 'r1')).toMatchObject({ state: 'ended', status: 'done', costUsd: 0.2, tokens: 90 })
    expect(chatRunState(next, 'r2')).toEqual({ state: 'going' })
  })

  it('end when quitting cut the turn off, or the prompt is gone', () => {
    const cut = { ...idle, lastTurnStatus: 'stopped' as const, items: [prompt('r1')] }
    expect(chatRunState(cut, 'r1')).toMatchObject({ state: 'ended', status: 'stopped' })
    expect(chatRunState({ ...idle, items: [] }, 'r1')).toEqual({ state: 'gone' })
    expect(chatRunState(undefined, 'r1')).toEqual({ state: 'gone' })
  })

  it('hold up later ones, except one that waits for an approval too long', () => {
    expect(isBlocking(run(), 'wait')).toBe(true)
    expect(isBlocking(run({ isStuck: true }), 'wait')).toBe(false)
    expect(isBlocking(run({ isStuck: true }), 'skip')).toBe(true)
    expect(isBlocking(run({ status: 'queued', retryAt: 9 }), 'wait')).toBe(true)
    expect(isBlocking(run({ status: 'queued' }), 'wait')).toBe(false)
    expect(isBlocking(run({ status: 'done' }), 'wait')).toBe(false)
  })
})

describe('chat channels', () => {
  const prompt = (id: string, patch: Partial<UserItem> = {}): UserItem => ({
    id,
    kind: 'user',
    text: 'hi',
    images: [],
    messageId: null,
    fileSnapshot: { kind: 'none' },
    ...patch
  })
  const request = (patch: Partial<GithubRequest> = {}): GithubRequest => ({
    id: 'r1',
    botId: 'b1',
    triggerId: null,
    event: 'mentioned',
    requester: 'ana-k',
    asker: 'asker',
    access: 'supervised',
    repo: 'rs/cors',
    number: 201,
    url: 'https://github.com/rs/cors/issues/201#issuecomment-1',
    text: '@moss look',
    title: 'CORS preflight fails',
    test: null,
    prompt: '[GitHub · …]',
    reply: true,
    receivedAt: 1,
    state: 'delivered',
    ...patch
  })

  it('files each prompt under its channel', () => {
    expect(chatFilterOf(prompt('a'))).toBe('you')
    expect(chatFilterOf(null)).toBe('you')
    expect(chatFilterOf(prompt('b', { text: '[Trigger "Triage" · scheduled]' }))).toBe('triggers')
    expect(chatFilterOf(prompt('c', { request: promptRequestOf(request(), null) }))).toBe('triggers')
    expect(chatFilterOf(prompt('d', { request: promptRequestOf(request(), { name: 'Mentions' }) }))).toBe('triggers')
  })

  it('tags a request with where it came from and its cap', () => {
    expect(promptRequestOf(request({ number: null }), null)).toMatchObject({
      source: 'github',
      requestId: 'r1',
      reference: 'rs/cors',
      access: 'supervised',
      reply: true,
      trigger: null
    })
  })

  it('finds the replies due once each, from the last answer of the turn', () => {
    const tag = promptRequestOf(request(), null)
    const items: Array<ChatItem> = [
      prompt('p1', { request: tag, turn: { durationMs: 1, status: 'done', costUsd: null } }),
      { id: 'a1', kind: 'assistant', text: 'Looking.' },
      { id: 'a2', kind: 'assistant', text: 'Fixed in #220.' },
      prompt('p2', { request: { ...tag, requestId: 'r2' }, turn: { durationMs: 1, status: 'failed', costUsd: null } }),
      prompt('p3', { request: { ...tag, requestId: 'r3' } }),
      prompt('p4', { turn: { durationMs: 1, status: 'done', costUsd: null } }),
      prompt('p5', {
        request: { ...tag, requestId: 'r5', runId: 'run' },
        turn: { durationMs: 1, status: 'done', costUsd: null }
      })
    ]
    expect(repliesDue(items, new Set())).toEqual([
      { requestId: 'r1', text: 'Fixed in #220.' },
      { requestId: 'r2', text: null }
    ])
    expect(repliesDue(items, new Set(['r1', 'r2']))).toEqual([])
    expect(turnReply(items, 'missing')).toBeNull()
  })

  it('reads logins and repositories as GitHub writes them', () => {
    expect(isGithubLogin('ana-k')).toBe(true)
    expect(isGithubLogin('ana--k')).toBe(false)
    expect(isGithubLogin('-ana')).toBe(false)
    expect(isGithubLogin('ana_k')).toBe(false)
    expect(repoFromInput(' https://github.com/rs/cors.git ')).toBe('rs/cors')
    expect(repoFromInput('pallets/itsdangerous/')).toBe('pallets/itsdangerous')
    expect(repoFromInput('cors')).toBeNull()
    expect(repoFromInput('rs/cors/pulls')).toBeNull()
  })

  it('takes the last words for a pull request out of an answer', () => {
    const block = (text: string) => `<pull-request>\n${text}\n</pull-request>`
    expect(splitReply(`Fixed.\n\n${block('fix: login\n\nIt works.\n\n- one')}`)).toEqual({
      reply: 'Fixed.',
      words: { title: 'fix: login', text: 'It works.\n\n- one' }
    })
    expect(splitReply(`${block('one')} and ${block('two')}`)).toEqual({
      reply: 'and',
      words: { title: 'two', text: '' }
    })
    expect(splitReply(block(''))).toEqual({ reply: null, words: null })
    expect(splitReply('No <pull-request> here')).toEqual({ reply: 'No <pull-request> here', words: null })
    expect(splitReply(null)).toEqual({ reply: null, words: null })
  })

  it('says why there is no pull request, only when one was wanted and without names', () => {
    const none = { pullRequest: null, leftOut: ['notes.txt'], hasCommits: false, hold: null, problem: null }
    const held = { ...none, hold: { kind: 'secret' as const, file: 'plans/.env' } }
    expect(noteOfWork(none, true)).toBeNull()
    expect(noteOfWork(held, false)).toBeNull()
    expect(noteOfWork(held, true)).toMatch(/^My changes have .* looks private/)
    expect(noteOfWork(held, true)).not.toContain('.env')
    expect(noteOfWork({ ...none, pullRequest: 'https://github.com/a/b/pull/1' }, true)).toContain('/pull/1')
    expect(noteOfWork({ ...none, hold: { kind: 'tooMany', limit: 1000 } }, true)).toContain('1000 files')
    expect(noteOfWork({ ...none, hold: { kind: 'startNotPublished' } }, true)).toContain('not on GitHub yet')
  })
})
