import { describe, expect, it } from 'vitest'
import type { Command } from '@mood-code/protocol'
import '@/lib/test-page'
import { newItem } from '@/features/bots/board'
import { requestFrom } from '@/features/bots/caps'
import type { TriggerRun } from '@/features/bots/types'
import { aPrompt, aThread } from '@/features/orchestration/fixtures'
import type { PromptRequest, Thread } from '@/features/workspace/types'
import type { Bot, ProviderInstance, ServiceStatus, Trigger } from '@/lib/ipc'
import { botThreadRefusal, toBotHome, toBotView, toPromptRequestView, withNextRuns } from './bot-views'
import type { BotFacts } from './bot-views'
import { byteLength } from './clip'
import { BOT_COMMENTS_SHOWN, BOT_DONE_ITEMS_SHOWN, BOT_TEXT_MAX_BYTES } from './constants'

const NOW = 1_000_000_000

const aTrigger = (patch: Partial<Trigger>): Trigger => ({
  id: 't1',
  name: 'Triage',
  when: { type: 'schedule', repeat: { type: 'daily', hour: 9, minute: 0 } },
  prompt: 'Triage the issues.',
  workIn: { type: 'chat' },
  access: 'full',
  enabled: true,
  overlap: 'skip',
  retries: 0,
  proposal: null,
  pullRequestsIn: null,
  anchorAt: 0,
  createdAt: 0,
  ...patch
})

const aBot = (patch: Partial<Bot> = {}): Bot => ({
  id: 'b1',
  handle: 'moss',
  name: 'Moss',
  instanceId: 'claude:default',
  model: null,
  homeFolder: '/h/moss',
  folderGone: false,
  projects: [{ id: 'p1', name: 'cors', path: '/code/cors' }],
  accessOwner: 'auto',
  accessOthersMax: 'supervised',
  face: { type: 'drawn', character: 'shy', color: 'red' },
  lookAround: { enabled: true, focus: '', everyHours: 4, weekdaysOnly: true, fromHour: 8, toHour: 20 },
  notify: 'all',
  paused: false,
  openReads: false,
  createdAt: 0,
  folder: 'bots/moss',
  purpose: 'Looks after cors.',
  starterTriggers: [],
  triggers: [],
  askers: [],
  github: { enabled: true, repos: ['rs/cors'], atOnce: 2 },
  people: [],
  commitsWork: true,
  ...patch
})

const claude = { id: 'claude:default', kind: 'claude', displayName: 'Work', enabled: true } as ProviderInstance

const facts = (patch: Partial<BotFacts> = {}): BotFacts => ({
  threads: [],
  approvals: {},
  questions: {},
  instances: [claude],
  items: [],
  suggestions: {},
  suggestionsSeenAt: {},
  looks: {},
  runs: {},
  github: {},
  services: {},
  ...patch
})

const item = (id: string, patch: Partial<ReturnType<typeof newItem>> = {}) =>
  newItem({ botId: 'b1', title: id, by: 'owner', ...patch }, id, NOW)

const asked = { requester: 'ana-k', trigger: null } as PromptRequest

describe('toBotView', () => {
  it('counts what needs the owner and says what is missing', () => {
    const bot = aBot({ triggers: [aTrigger({ proposal: { by: 'ana-k', cap: 'supervised' } })], folderGone: true })
    const items = [item('a', { state: 'needsYou' }), item('b'), { ...item('c', { state: 'needsYou' }), botId: 'b2' }]
    expect(toBotView(bot, facts({ items, instances: [{ ...claude, enabled: false }] }))).toMatchObject({
      needsYou: 2,
      ring: 'needsYou',
      activity: 'Looks after cors.',
      activityAt: null,
      folderGone: true,
      agentMissing: true
    })
    expect(toBotView(aBot({ paused: true }), facts({ instances: [] }))).toMatchObject({
      ring: 'snoozed',
      agentMissing: false
    })
  })

  it('names a picture instead of carrying it', () => {
    const view = (dataUrl: string) => toBotView(aBot({ face: { type: 'picture', dataUrl } }), facts()).face
    const first = view('data:image/png;base64,AAAA')
    expect(JSON.stringify(first)).not.toContain('AAAA')
    expect(view('data:image/png;base64,AAAA')).toEqual(first)
    expect(view('data:image/png;base64,AAAB')).not.toEqual(first)
  })
})

it('hashes a picture once, however often its bot is shown', () => {
  let reads = 0
  const face = {
    type: 'picture' as const,
    get dataUrl() {
      reads += 1
      return 'data:image/png;base64,AAAA'
    }
  }
  const bot = aBot({ face })
  toBotView(bot, facts())
  const once = reads
  for (let tick = 0; tick < 5; tick++) toBotView(bot, facts())
  expect(reads).toBe(once)
})

describe('toBotHome', () => {
  it('says who asked for the work that waits, and what it may use', () => {
    const approval = { requestId: 'r1', kind: 'command', tool: 'Bash', detail: 'ls', askedAt: 0 } as const
    const ana = requestFrom('github', 'ana-k', 'supervised')
    const choice = { instanceId: 'claude:default', model: null, effort: null, fast: false, ultracode: false }
    const chat = (id: string, items: Thread['items']) =>
      aThread(id, { bot: { botId: 'b1', role: 'chat' }, choice: { ...choice, access: 'auto' }, items })
    const threads = [
      chat('mine', [{ ...aPrompt('Mine'), by: 'owner' }]),
      chat('hers', [{ ...aPrompt('Hers'), request: ana }]),
      chat('unknown', [aPrompt('From before prompts said whose they are')])
    ]
    const approvals = Object.fromEntries(threads.map(({ id }) => [id, [approval]]))
    const { waiting } = toBotHome(aBot(), facts({ threads, approvals }), NOW)
    expect(waiting).toMatchObject([
      { threadId: 'mine', request: null, access: 'auto' },
      { threadId: 'hers', request: { requester: 'ana-k', source: 'github' }, access: 'supervised' },
      { threadId: 'unknown', request: { requester: null } }
    ])
  })

  it('sends the whole text of a proposal, and clips only a trigger that is already agreed on', () => {
    const prompt = `${'ü'.repeat(BOT_TEXT_MAX_BYTES)} and push to main`
    const triggers = [
      aTrigger({ prompt, proposal: { by: 'ana-k', cap: 'supervised' } }),
      aTrigger({ id: 't2', prompt })
    ]
    const [proposed, agreed] = toBotHome(aBot({ triggers }), facts(), NOW).triggers
    expect(proposed?.prompt).toBe(prompt)
    expect(proposed?.promptTruncated).toBeUndefined()
    expect(agreed?.promptTruncated).toBe(true)
  })

  it('orders the board like the desktop and keeps the latest closed items', () => {
    const done = Array.from({ length: BOT_DONE_ITEMS_SHOWN + 2 }, (_, index) => ({
      ...item(`done-${index}`, { state: 'done' }),
      updatedAt: index
    }))
    const items = [...done, item('planned'), item('needs', { state: 'needsYou', by: 'bot', request: asked })]
    const { board, doneOmitted } = toBotHome(aBot(), facts({ items }), NOW)
    expect(board.slice(0, 3).map(({ id }) => id)).toEqual(['needs', 'planned', `done-${BOT_DONE_ITEMS_SHOWN + 1}`])
    expect(board[0]).toMatchObject({ askedBy: 'ana-k', canHandOver: true })
    expect(board.at(-1)).toMatchObject({ column: 'done', canHandOver: false, askedBy: null })
    expect(doneOmitted).toBe(2)
  })

  it('clips long notes and leaves out old comments', () => {
    const comments = Array.from({ length: 12 }, (_, at) => ({ id: `${at}`, by: 'owner' as const, text: `c${at}`, at }))
    const items = [item('a', { note: 'ü'.repeat(BOT_TEXT_MAX_BYTES), comments })]
    const [view] = toBotHome(aBot(), facts({ items }), NOW).board
    expect(byteLength(view?.note ?? '')).toBeLessThanOrEqual(BOT_TEXT_MAX_BYTES)
    expect(view).toMatchObject({ noteTruncated: true, commentCount: 12 })
    expect(view?.comments.map(({ text }) => text)).toHaveLength(BOT_COMMENTS_SHOWN)
    expect(view?.comments.at(-1)?.text).toBe('c11')
  })

  it('says what a trigger does, with the access its runs really get', () => {
    const triggers = [
      aTrigger({ workIn: { type: 'worktree', projectId: 'p1' } }),
      aTrigger({ id: 't2', access: 'supervised', proposal: { by: 'ana-k', cap: 'supervised' } })
    ]
    const run = { startedAt: 5, status: 'timedOut', threadId: 'w1' } as TriggerRun
    const home = toBotHome(aBot({ triggers }), facts({ runs: { t1: [run] } }), NOW)
    expect(withNextRuns(home, { t1: 77 }).triggers).toMatchObject([
      {
        access: 'auto',
        worksIn: { type: 'worktree', projectName: 'cors' },
        proposedBy: null,
        nextRunAt: 77,
        lastRun: { at: 5, status: 'failed', threadId: 'w1' }
      },
      { access: 'supervised', proposedBy: 'ana-k', nextRunAt: null, lastRun: null }
    ])
  })

  it('shows a channel as off before anything else', () => {
    const github = {
      b1: { state: 'error', message: 'No network', login: null, checkedAt: null, resumesAt: null }
    } as const
    const channel = (bot: Bot) => toBotHome(bot, facts({ github }), NOW).channels[0]
    expect(channel(aBot())).toMatchObject({ state: 'error', message: 'No network' })
    expect(channel(aBot({ paused: true }))).toMatchObject({ state: 'paused' })
    expect(channel(aBot({ github: { enabled: true, repos: [], atOnce: 2 } }))).toMatchObject({
      state: 'off',
      message: null
    })
  })
})

it('keeps ids and trigger runs out of the request a phone sees', () => {
  const view = toPromptRequestView({
    source: 'github',
    requestId: 'r1',
    requester: 'ana-k',
    asker: null,
    access: 'supervised',
    reference: 'rs/cors#12',
    url: null,
    text: 'Look',
    trigger: null,
    reply: true,
    runId: 'run-1'
  })
  expect(Object.keys(view)).not.toEqual(expect.arrayContaining(['requestId']))
  expect(view).toMatchObject({ requester: 'ana-k', asker: null, access: 'supervised', text: 'Look' })
})

describe('botThreadRefusal', () => {
  const refuses = (command: Command, bot: Thread['bot']) => botThreadRefusal(command, { bot }) !== null
  const chat = { botId: 'b1', role: 'chat' } as const

  it('leaves workers and plain threads alone', () => {
    const settle: Command = { type: 'settle', threadId: 't', settled: true }
    expect(refuses(settle, undefined)).toBe(false)
    expect(refuses(settle, { botId: 'b1', role: 'worker', source: 'chat', requester: null })).toBe(false)
    expect(refuses(settle, { ...chat, side: true })).toBe(false)
    expect(refuses(settle, chat)).toBe(true)
  })

  it('lets a look be read and stopped only', () => {
    const look = { botId: 'b1', role: 'look' } as const
    expect(refuses({ type: 'getTranscript', threadId: 't' }, look)).toBe(false)
    expect(refuses({ type: 'interrupt', threadId: 't' }, look)).toBe(false)
    expect(refuses({ type: 'rewindThread', threadId: 't', itemId: 'i', restoreFiles: true }, look)).toBe(true)
    expect(refuses({ type: 'gitCommit', threadId: 't', message: '', plan: 'commit' }, look)).toBe(true)
  })
})

it('says where the runs of a Slack or Linear trigger open draft pull requests', () => {
  const bot = aBot({
    triggers: [
      aTrigger({ when: { type: 'slack', channels: [{ id: 'C1', name: 'dev' }] }, pullRequestsIn: 'rs/cors' }),
      aTrigger({ id: 't2', when: { type: 'linear', event: 'labelAdded', teams: [], label: 'bot:moss' } })
    ]
  })
  const [slack, linear] = toBotHome(bot, facts(), NOW).triggers
  expect(slack).toMatchObject({ kind: 'slack', pullRequestsIn: 'rs/cors' })
  expect(linear?.kind).toBe('linear')
  expect(linear).not.toHaveProperty('pullRequestsIn')
  const off = toBotHome({ ...bot, commitsWork: false }, facts(), NOW).triggers
  expect(off[0]).not.toHaveProperty('pullRequestsIn')
})

it('tells when Slack stopped letting the bot in, and leaves out a service no trigger uses', () => {
  const bot = aBot({ triggers: [aTrigger({ when: { type: 'slack', channels: [{ id: 'C1', name: 'dev' }] } })] })
  const slack: ServiceStatus = {
    state: 'signedOut',
    login: null,
    checkedAt: null,
    resumesAt: null,
    message: 'The token was revoked',
    isBehind: false,
    leftChannels: []
  }
  const { channels } = toBotHome(bot, facts({ services: { slack, linear: slack } }), NOW)
  expect(channels.slice(1)).toEqual([
    { source: 'slack', state: 'signedOut', repos: ['#dev'], message: 'The token was revoked' }
  ])
})
