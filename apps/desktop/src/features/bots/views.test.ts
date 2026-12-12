import { describe, expect, it } from 'vitest'
import type { ChatItem, Thread, ThreadBot, UserItem } from '@/features/workspace/types'
import type { Bot, ChannelRequest, Trigger } from '@/lib/ipc'
import type { TriggerRun } from './types'
import {
  botHandle,
  botThreadIds,
  chatFilterOf,
  chatOf,
  isGithubLogin,
  lowerAccess,
  needsYouCount,
  pickBotProject,
  promptRequestOf,
  repeatFromToolArgs,
  repeatText,
  repliesDue,
  repoFromInput,
  runEnd,
  triggerAfter,
  triggerEntries,
  triggerPrompt,
  turnReply,
  workInFromToolArgs,
  workersOf
} from './views'

const thread = (id: string, bot: ThreadBot | undefined, patch: Partial<Thread> = {}) =>
  ({ id, bot, archivedAt: null, turnStartedAt: null, lastTurnEndedAt: null, updatedAt: 0, ...patch }) as Thread

const worker = (botId: string): ThreadBot => ({ botId, role: 'worker', source: 'chat', requester: null })

describe('botHandle', () => {
  it('follows the Rust slug rule', () => {
    expect(botHandle('Moss')).toBe('moss')
    expect(botHandle('  Fern  Bot! ')).toBe('fern-bot')
    expect(botHandle('Ünïcode')).toBe('n-code')
    expect(botHandle('日本')).toBe('bot')
    expect(botHandle('a'.repeat(50))).toHaveLength(32)
  })
})

describe('bot threads', () => {
  const threads = [
    thread('archived-chat', { botId: 'b1', role: 'chat' }, { archivedAt: 2 }),
    thread('chat', { botId: 'b1', role: 'chat' }),
    thread('old', worker('b1'), { updatedAt: 1 }),
    thread('new', worker('b1'), { updatedAt: 5 }),
    thread('gone', worker('b1'), { archivedAt: 3 }),
    thread('other', worker('b2')),
    thread('plain', undefined)
  ]

  it('finds the chat and the live workers, newest first', () => {
    expect(chatOf(threads, 'b1')?.id).toBe('chat')
    expect(chatOf(threads, 'b3')).toBeNull()
    expect(workersOf(threads, 'b1').map((item) => item.id)).toEqual(['new', 'old'])
    expect(botThreadIds(threads, 'b1')).toEqual(['archived-chat', 'chat', 'old', 'new', 'gone'])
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
  ...patch
})

describe('trigger entries', () => {
  const bot = { id: 'b1', paused: false, triggers: [trigger()] } as Bot

  it('count from the latest run and say when one is going', () => {
    expect(triggerAfter(trigger(), [])).toBe(100)
    expect(triggerAfter(trigger(), [run({ startedAt: 50 }), run({ startedAt: 900 })])).toBe(900)
    expect(triggerEntries([bot], { t1: [run()] })).toEqual([
      {
        id: 't1',
        botId: 'b1',
        repeat: { type: 'weekdays', hour: 9, minute: 0 },
        enabled: true,
        after: 500,
        running: true
      }
    ])
  })

  it('turn off with the trigger or a paused bot, and skip event triggers', () => {
    const paused = { ...bot, paused: true }
    expect(triggerEntries([paused], {})[0]?.enabled).toBe(false)
    expect(triggerEntries([{ ...bot, triggers: [trigger({ enabled: false })] }], {})[0]?.enabled).toBe(false)
    const github = trigger({ when: { type: 'github', event: 'ciFailed', repos: [], branch: null, label: null } })
    expect(triggerEntries([{ ...bot, triggers: [github] }], {})).toEqual([])
  })
})

describe('lowerAccess', () => {
  it('takes the lower level', () => {
    expect(lowerAccess('auto', 'supervised')).toBe('supervised')
    expect(lowerAccess('autoEdits', 'full')).toBe('autoEdits')
  })
})

describe('repeatFromToolArgs', () => {
  it('reads each kind', () => {
    expect(repeatFromToolArgs({ every: 'weekday', hour: 9 })).toEqual({ type: 'weekdays', hour: 9, minute: 0 })
    expect(repeatFromToolArgs({ every: 'hour', minute: 15 })).toEqual({ type: 'hourly', minute: 15 })
    expect(repeatFromToolArgs({ every: 'week', weekday: 5, hour: 17, minute: 30 })).toEqual({
      type: 'weekly',
      weekday: 5,
      hour: 17,
      minute: 30
    })
    expect(repeatFromToolArgs({ every: 'cron', cron: ' 0 9 * * 1-5 ' })).toEqual({
      type: 'custom',
      cron: '0 9 * * 1-5'
    })
  })

  it('refuses missing or bad fields', () => {
    for (const args of [
      {},
      { every: 'daily', hour: 9 },
      { every: 'day' },
      { every: 'day', hour: 24 },
      { every: 'day', hour: 9, minute: 7.5 },
      { every: 'week', hour: 9 },
      { every: 'cron', cron: '  ' }
    ]) {
      expect(repeatFromToolArgs(args)).toHaveProperty('refusal')
    }
  })

  it('describes repeats in English for the agent', () => {
    expect(repeatText({ type: 'weekdays', hour: 9, minute: 5 })).toBe('every weekday at 09:05')
    expect(repeatText({ type: 'weekly', weekday: 5, hour: 17, minute: 0 })).toBe('every Friday at 17:00')
  })
})

describe('workInFromToolArgs', () => {
  const cors = { id: 'p1', name: 'cors', path: '/w/cors' }
  const bot = { name: 'Moss', projects: [cors] }

  it('defaults to the chat and picks a project for workers', () => {
    expect(workInFromToolArgs(bot, [cors], {})).toEqual({ type: 'chat' })
    expect(workInFromToolArgs(bot, [cors], { workIn: 'worktree', project: 'cors' })).toEqual({
      type: 'worktree',
      projectId: 'p1'
    })
    expect(workInFromToolArgs(bot, [cors], { workIn: 'checkout' })).toEqual({ type: 'checkout', projectId: 'p1' })
    expect(workInFromToolArgs(bot, [cors], { workIn: 'cloud' })).toHaveProperty('refusal')
    expect(workInFromToolArgs(bot, [], { workIn: 'worktree', project: 'cors' })).toHaveProperty('refusal')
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

describe('runEnd', () => {
  const idle = { turnStartedAt: null, queue: [], lastTurnEndedAt: 800, lastTurnStatus: 'done' as const }

  it('waits while the thread has work for the run', () => {
    expect(runEnd(run(), { ...idle, turnStartedAt: 700 }, 1000)).toBeNull()
    expect(runEnd(run(), { ...idle, queue: [{ id: 'q', text: 'x', images: [] }] }, 1000)).toBeNull()
    expect(runEnd(run(), { ...idle, lastTurnEndedAt: 400 }, 1000)).toBeNull()
  })

  it('ends with the turn, or fails when the thread is gone', () => {
    expect(runEnd(run(), idle, 1000)).toEqual({ status: 'done', endedAt: 800, reason: null })
    expect(runEnd(run(), undefined, 1000)).toEqual({
      status: 'failed',
      endedAt: 1000,
      reason: 'its thread was deleted'
    })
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
  const request = (patch: Partial<ChannelRequest> = {}): ChannelRequest => ({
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
    expect(chatFilterOf(prompt('c', { request: promptRequestOf(request(), null) }))).toBe('github')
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
      prompt('p4', { turn: { durationMs: 1, status: 'done', costUsd: null } })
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
})
