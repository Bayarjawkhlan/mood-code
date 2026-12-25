import type {
  BotBoardColumn,
  BotHomeView,
  BotItemView,
  BotWaitingView,
  ChatItemView,
  PromptRequestView,
  ThreadBotView,
  ThreadSummary
} from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import {
  askedFor,
  boardColumns,
  botThreads,
  homeChatOf,
  isHomeEmpty,
  isOwnRequest,
  lowerAccess,
  webLink
} from './utils'

const thread = (id: string, patch: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id,
  projectId: null,
  title: id,
  agent: 'claude',
  status: 'idle',
  turnStartedAt: null,
  lastActivityAt: 0,
  unread: false,
  pinned: false,
  snoozedUntil: null,
  settledAt: null,
  pendingApprovals: 0,
  queued: 0,
  subThreadsRunning: 0,
  limit: null,
  preview: '',
  ...patch
})

const chat = (isHome = false): ThreadBotView => ({ role: 'chat', botId: 'moss', isHome })
const worker = (requester: string | null): ThreadBotView => ({
  role: 'worker',
  botId: 'moss',
  source: 'github',
  requester
})

const request = (patch: Partial<PromptRequestView> = {}): PromptRequestView => ({
  source: 'github',
  requester: 'ana-k',
  trigger: null,
  reference: null,
  url: null,
  text: null,
  asker: 'asker',
  access: 'supervised',
  ...patch
})

const prompt = (id: string, from?: PromptRequestView): ChatItemView =>
  ({ kind: 'user', id, text: id, ...(from && { request: from }) }) as ChatItemView

const threads = {
  look: thread('look', { bot: { role: 'look', botId: 'moss' } }),
  old: thread('old', { bot: chat(), lastActivityAt: 1 }),
  worker: thread('worker', { bot: worker(null), lastActivityAt: 9 }),
  home: thread('home', { bot: chat(true) }),
  done: thread('done', { bot: chat(), settledAt: 5 }),
  other: thread('other', { bot: { role: 'chat', botId: 'pixel', isHome: true } }),
  plain: thread('plain')
}

describe('botThreads', () => {
  it('lists the home chat first, then the newest, with settled ones apart and without looks', () => {
    const { active, settled } = botThreads(threads, 'moss')
    expect(active.map((item) => item.id)).toEqual(['home', 'worker', 'old'])
    expect(settled.map((item) => item.id)).toEqual(['done'])
  })

  it('finds the home chat of the bot that was asked for', () => {
    expect(homeChatOf(threads, 'pixel')?.id).toBe('other')
    expect(homeChatOf(threads, 'fern')).toBeUndefined()
  })
})

describe('boardColumns', () => {
  it('puts what needs the person first and leaves empty columns out', () => {
    const item = (id: string, column: BotBoardColumn) => ({ id, column }) as BotItemView
    const columns = boardColumns([item('a', 'done'), item('b', 'working'), item('c', 'needsYou'), item('d', 'working')])
    expect(columns.map(({ column, items }) => [column, items.map(({ id }) => id)])).toEqual([
      ['needsYou', ['c']],
      ['working', ['b', 'd']],
      ['done', ['a']]
    ])
  })
})

describe('isHomeEmpty', () => {
  const home: BotHomeView = {
    botId: 'fern',
    purpose: null,
    agent: 'Claude Code',
    model: null,
    accessOwner: 'auto',
    accessOthers: 'supervised',
    projects: [],
    waiting: [],
    suggestions: [],
    looksEveryHours: 4,
    lastLook: null,
    board: [],
    doneOmitted: 0,
    channels: [{ source: 'slack', state: 'off', repos: [], message: null }],
    triggers: []
  }

  it('holds only while nothing was done, asked or connected', () => {
    expect(isHomeEmpty(home)).toBe(true)
    expect(isHomeEmpty({ ...home, doneOmitted: 2 })).toBe(false)
    expect(isHomeEmpty({ ...home, channels: [{ source: 'slack', state: 'error', repos: [], message: 'x' }] })).toBe(
      false
    )
  })
})

describe('askedFor', () => {
  const asks = (id: string, from: PromptRequestView | null, requestId = 'r1') =>
    ({
      threadId: id,
      title: id,
      request: from,
      access: 'supervised',
      approvals: [{ requestId, kind: 'command', tool: 'Bash', detail: 'ls' }],
      questions: []
    }) as BotWaitingView
  const ask = (patch: Partial<Parameters<typeof askedFor>[0]>) =>
    askedFor({ thread: threads.home, items: [], access: 'full', waiting: [], open: ['r1'], ...patch })

  it('goes by the last prompt and names the lower of both access levels', () => {
    const items = [prompt('mine'), prompt('hers', request({ access: 'supervised' }))]
    expect(ask({ items })).toEqual({ request: request(), access: 'supervised' })
    expect(ask({ items: items.toReversed() })).toEqual({ request: null, access: 'full' })
  })

  it('names who a worker was started for when its own prompt does not say', () => {
    const asked = ask({ thread: thread('w', { bot: worker('ana-k') }), items: [prompt('p')], access: 'supervised' })
    expect(asked?.request).toMatchObject({ source: 'github', requester: 'ana-k', asker: null })
    expect(ask({ thread: thread('w', { bot: worker('ana-k') }) })?.request).toMatchObject({ requester: 'ana-k' })
  })

  it('takes the entry of the bot’s page when no prompt is loaded or the access could not be read', () => {
    expect(ask({ waiting: [asks('home', request())] })).toEqual({ request: request(), access: 'supervised' })
    expect(ask({ waiting: [asks('home', null)] })).toEqual({ request: null, access: 'supervised' })
    const items = [prompt('hers', request({ access: 'auto' }))]
    expect(ask({ items, access: undefined })).toEqual({ request: request({ access: 'auto' }), access: 'auto' })
    expect(ask({ items: [prompt('mine')], access: undefined })).toEqual({ request: null, access: null })
  })

  it('says that it is not known who asked instead of nothing, and never calls it the owner’s own', () => {
    expect(ask({})).toEqual({ request: 'unknown', access: 'full' })
    expect(ask({ access: undefined })).toEqual({ request: 'unknown', access: null })
    expect(ask({ thread: threads.worker })?.request).toBe('unknown')
    expect(ask({ waiting: [asks('old', null)] })?.request).toBe('unknown')
    expect(ask({ waiting: [asks('home', null, 'an older one')] })?.request).toBe('unknown')
  })

  it('says nothing for a thread without a bot', () => {
    expect(ask({ thread: threads.plain, items: [prompt('p')] })).toBeNull()
  })
})

it('orders access from Supervised to Full access', () => {
  expect(lowerAccess('auto', 'autoEdits')).toBe('autoEdits')
  expect(lowerAccess('supervised', 'full')).toBe('supervised')
})

it('counts the owner writing from a channel as their own request', () => {
  expect(isOwnRequest(null)).toBe(true)
  expect(isOwnRequest(request({ asker: 'owner' }))).toBe(true)
  expect(isOwnRequest(request({ asker: 'asker' }))).toBe(false)
})

it('opens only web links', () => {
  expect(webLink('https://github.com/a/b')).toBe('https://github.com/a/b')
  expect(webLink('javascript:alert(1)')).toBeNull()
  expect(webLink('moodcode://pair')).toBeNull()
})
