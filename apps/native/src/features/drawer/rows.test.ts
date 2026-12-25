import type { BotRing, BotView, ProjectView, ThreadSummary } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { type DrawerRow, drawerRowKey, drawerRows, toggleFolded } from './rows'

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

const project = (id: string, patch: Partial<ProjectView> = {}): ProjectView => ({
  id,
  name: id,
  path: `/${id}`,
  shortName: id,
  color: 'slate',
  pinned: false,
  archived: false,
  ...patch
})

const bot = (id: string, needsYou = 0, ring: BotRing = 'idle'): BotView => ({
  id,
  handle: `${id}-bot`,
  name: id,
  face: { type: 'picture', pictureId: 'p' },
  paused: false,
  muted: false,
  unread: false,
  ring,
  activity: '',
  activityAt: null,
  needsYou,
  workersRunning: 0,
  newSuggestions: 0,
  folderGone: false,
  agentMissing: false
})

const build = (threads: ThreadSummary[], patch: Partial<Parameters<typeof drawerRows>[0]> = {}) =>
  drawerRows({
    pages: ['inbox', 'threads'],
    bots: [],
    botsFolded: false,
    projects: [project('app'), project('site')],
    threads: Object.fromEntries(threads.map((item) => [item.id, item])),
    query: '',
    sorting: 'activity',
    foldedProjects: [],
    settledOpen: false,
    hideSettled: false,
    hiddenOpen: false,
    canSearchMessages: false,
    ...patch
  })

const keys = (rows: DrawerRow[]) => rows.map(drawerRowKey)

describe('drawerRows', () => {
  it('lists pages, projects with their threads, threads without a project, then a folded Settled group', () => {
    const rows = build([
      thread('old', { projectId: 'app', lastActivityAt: 1 }),
      thread('new', { projectId: 'app', lastActivityAt: 2 }),
      thread('loose'),
      thread('done', { projectId: 'app', status: 'settled', settledAt: 1 })
    ])
    expect(keys(rows)).toEqual([
      'page:inbox',
      'page:threads',
      'heading:projects',
      'project:app',
      'new',
      'old',
      'project:site',
      'heading:loose',
      'loose',
      'settledHeading'
    ])
  })

  it('folds a project to one row that keeps its count and most urgent status', () => {
    const rows = build(
      [
        thread('a', { projectId: 'app', unread: true }),
        thread('b', { projectId: 'app', status: 'running' }),
        thread('c', { projectId: 'app', pendingApprovals: 1 })
      ],
      { foldedProjects: ['app'], projects: [project('app')], pages: [] }
    )
    expect(keys(rows)).toEqual(['heading:projects', 'project:app'])
    expect(rows[1]).toMatchObject({ count: 3, ring: 'needsYou', open: false })
  })

  it('puts pinned projects first, leaves hidden ones out and keeps a thread of an unknown project', () => {
    const rows = build([thread('stray', { projectId: 'gone' }), thread('quiet', { projectId: 'secret' })], {
      projects: [project('app'), project('site', { pinned: true }), project('secret', { archived: true })],
      pages: []
    })
    expect(keys(rows)).toEqual([
      'heading:projects',
      'project:site',
      'project:app',
      'heading:loose',
      'stray',
      'hiddenHeading'
    ])
  })

  it('lists pinned threads first, once, and leaves them out of their project', () => {
    const rows = build([
      thread('a', { projectId: 'app', pinned: true, lastActivityAt: 1 }),
      thread('b', { projectId: 'app', lastActivityAt: 2 }),
      thread('c', { pinned: true, lastActivityAt: 3 }),
      thread('done', { projectId: 'app', pinned: true, status: 'settled', settledAt: 1 })
    ])
    expect(keys(rows)).toEqual([
      'page:inbox',
      'page:threads',
      'heading:pinned',
      'c',
      'a',
      'heading:projects',
      'project:app',
      'b',
      'project:site',
      'settledHeading'
    ])
    expect(rows[4]).toMatchObject({ project: { id: 'app' } })
    expect(rows[6]).toMatchObject({ count: 1 })
  })

  it('finds a pinned thread by its title and by its project', () => {
    const threads = [
      thread('Fix login', { projectId: 'app', pinned: true }),
      thread('Palette', { projectId: 'site', pinned: true })
    ]
    expect(keys(build(threads, { query: 'login' }))).toEqual(['heading:pinned', 'Fix login'])
    expect(keys(build(threads, { query: 'site' }))).toEqual([
      'heading:pinned',
      'Palette',
      'heading:projects',
      'project:site'
    ])
  })

  it('searches projects by name and threads by title, through folds, hidden projects and Settled', () => {
    const threads = [
      thread('Fix login', { projectId: 'app' }),
      thread('Write docs', { projectId: 'app' }),
      thread('Palette', { projectId: 'login-page' }),
      thread('Login copy', { status: 'settled', settledAt: 1 })
    ]
    const rows = build(threads, {
      projects: [project('app'), project('login-page', { archived: true })],
      foldedProjects: ['app'],
      hideSettled: true,
      query: ' LOGIN '
    })
    expect(keys(rows)).toEqual([
      'heading:projects',
      'project:app',
      'Fix login',
      'project:login-page',
      'Palette',
      'settledHeading',
      'Login copy'
    ])
  })

  it('says so when a search finds nothing', () => {
    expect(keys(build([thread('a')], { query: 'zzz' }))).toEqual(['noMatch'])
  })

  it('leaves Settled out when the setting hides it', () => {
    const done = thread('done', { status: 'settled', settledAt: 1 })
    expect(keys(build([done], { hideSettled: true, projects: [], pages: [] }))).toEqual([])
  })
})

describe('toggleFolded', () => {
  it('adds a project and takes it out again', () => {
    expect(toggleFolded(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleFolded(['a', 'b'], 'a')).toEqual(['b'])
  })
})

describe('the Bots group', () => {
  const bots = [bot('moss', 2, 'working'), bot('pixel', 1, 'needsYou')]

  it('sits between the pages and the pinned threads, in the order sent', () => {
    const rows = build([thread('pin', { pinned: true })], { pages: ['inbox'], projects: [], bots })
    expect(rows.map((row) => row.type)).toEqual(['page', 'botsHeading', 'bot', 'bot', 'heading', 'pinned'])
    expect(rows.flatMap((row) => (row.type === 'bot' ? [row.bot.id] : []))).toEqual(['moss', 'pixel'])
  })

  it('says on its folded heading what the hidden bots need', () => {
    const rows = build([], { pages: [], projects: [], bots, botsFolded: true })
    expect(rows).toEqual([{ type: 'botsHeading', count: 2, needsYou: 3, ring: 'needsYou', open: false }])
  })

  it('is found by name or handle, also while folded', () => {
    const find = (query: string) => build([], { bots, botsFolded: true, query }).map((row) => row.type)
    expect(find('MOSS')).toEqual(['botsHeading', 'bot'])
    expect(find('@pixel-b')).toEqual(['botsHeading', 'bot'])
    expect(find('nothing')).toEqual(['noMatch'])
  })

  it('is left out without bots, and a bot’s chats never show among the threads', () => {
    const chat = thread('chat', { bot: { role: 'chat', botId: 'moss', isHome: false } })
    expect(build([chat], { pages: [], projects: [] })).toEqual([])
  })

  it('keeps hidden projects behind a heading of their own', () => {
    const projects = [project('app'), project('old', { archived: true }), project('away', { hidden: true })]
    expect(keys(build([], { projects, pages: [] }))).toEqual(['heading:projects', 'project:app', 'hiddenHeading'])
    expect(keys(build([], { projects, pages: [], hiddenOpen: true })).slice(2)).toEqual([
      'hiddenHeading',
      'hiddenProject:old',
      'hiddenProject:away'
    ])
  })

  it('offers all messages under what a search finds, and when it finds nothing', () => {
    const threads = [thread('login')]
    expect(keys(build(threads, { query: 'login', canSearchMessages: true })).at(-1)).toBe('messages')
    expect(keys(build(threads, { query: 'zzz', canSearchMessages: true }))).toEqual(['noMatch', 'messages'])
    expect(keys(build(threads, { canSearchMessages: true }))).not.toContain('messages')
  })
})
