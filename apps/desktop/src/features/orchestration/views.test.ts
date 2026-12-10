import { describe, expect, it } from 'vitest'
import type { ChatItem, Thread, ThreadParent, UserItem } from '@/features/workspace/types'
import {
  finalReply,
  isBusy,
  lastMessages,
  latestUserPrompt,
  nestSubThreads,
  parseThreadParent,
  readCount,
  toStart,
  turnChildCounts,
  wakePrompt
} from './views'

const TURN = 1_800_000_000_000

const parent = (patch: Partial<ThreadParent> = {}): ThreadParent => ({
  threadId: 'p',
  depth: 1,
  workspace: 'own',
  reason: { provider: { kind: 'parent' }, account: { kind: 'onlyAccount' } },
  ...patch
})

const thread = (patch: Partial<Thread>): Thread => ({
  id: 't',
  projectId: null,
  scratchPath: null,
  title: 'Sub',
  agent: 'claude',
  externalId: null,
  pendingStart: null,
  createdAt: TURN + 1000,
  updatedAt: TURN + 1000,
  settledAt: null,
  snoozedUntil: null,
  pinnedAt: null,
  archivedAt: null,
  turnStartedAt: null,
  lastTurnEndedAt: null,
  lastTurnDurationMs: null,
  lastTurnStatus: null,
  choice: null,
  queue: [],
  unread: false,
  items: [],
  subThreads: [],
  parent: parent(),
  ...patch
})

const user = (text: string, patch: Partial<UserItem> = {}): UserItem => ({
  id: `u-${text}`,
  kind: 'user',
  text,
  images: [],
  messageId: null,
  fileSnapshot: { kind: 'none' },
  ...patch
})

const reply = (text: string): ChatItem => ({ id: `a-${text}`, kind: 'assistant', text })

describe('parseThreadParent', () => {
  it('keeps a saved link with its reason', () => {
    const saved = parent({
      depth: 2,
      workspace: 'shared',
      waiting: true,
      reason: {
        provider: { kind: 'namedInPrompt', word: 'codex' },
        account: { kind: 'mostRoom', fiveHourLeft: 80, weeklyLeft: null }
      }
    })
    expect(parseThreadParent(JSON.parse(JSON.stringify(saved)))).toEqual({ parent: saved })
  })

  it('drops a link without a parent id and repairs a broken reason', () => {
    expect(parseThreadParent({ depth: 1 })).toEqual({})
    expect(parseThreadParent('p')).toEqual({})
    expect(
      parseThreadParent({
        threadId: 'p',
        depth: 0,
        workspace: 'x',
        reason: { account: { kind: 'mostRoom', fiveHourLeft: 140 } }
      })
    ).toEqual({
      parent: parent({
        reason: { provider: { kind: 'parent' }, account: { kind: 'mostRoom', fiveHourLeft: null, weeklyLeft: null } }
      })
    })
  })
})

describe('toStart', () => {
  it('starts the oldest waiting sub-threads while the cap has room', () => {
    const children = [
      thread({ id: 'running', turnStartedAt: TURN }),
      thread({ id: 'late', createdAt: TURN + 3, parent: parent({ waiting: true }) }),
      thread({ id: 'early', createdAt: TURN + 2, parent: parent({ waiting: true }) }),
      thread({ id: 'idle', lastTurnStatus: 'done' })
    ]
    expect(toStart(children, 2).map((child) => child.id)).toEqual(['early'])
    expect(toStart(children, 3).map((child) => child.id)).toEqual(['early', 'late'])
    expect(toStart(children, 1)).toEqual([])
  })
})

describe('latestUserPrompt', () => {
  it('skips wake turns and hand-offs, which the user did not write', () => {
    const items = [
      user('ask codex to review'),
      reply('ok'),
      user('results', { wake: true }),
      user('handoff', { handoff: true })
    ]
    expect(latestUserPrompt(items)).toBe('ask codex to review')
    expect(latestUserPrompt([])).toBe('')
  })
})

describe('finalReply', () => {
  it('takes the last non-empty reply of the last turn only', () => {
    expect(finalReply([user('a'), reply('first'), reply('second'), reply('  ')])).toBe('second')
    expect(finalReply([user('a'), reply('old'), user('b')])).toBeNull()
  })
})

describe('turnChildCounts', () => {
  it('counts sub-threads this turn started and the ones still working or queued', () => {
    const children = [
      thread({ id: 'before', createdAt: TURN - 1, turnStartedAt: TURN }),
      thread({ id: 'working', turnStartedAt: TURN + 5 }),
      thread({ id: 'queued', parent: parent({ waiting: true }) }),
      thread({ id: 'done', lastTurnStatus: 'done' })
    ]
    expect(turnChildCounts(TURN, children)).toEqual({ running: 2, started: 3 })
    expect(turnChildCounts(null, children)).toEqual({ running: 0, started: 0 })
    expect(children.filter(isBusy).map((child) => child.id)).toEqual(['before', 'working', 'queued'])
  })
})

describe('lastMessages', () => {
  it('shows prompts, replies and posted results, newest last', () => {
    const items: Array<ChatItem> = [
      user('first'),
      reply('one'),
      user('wake', { wake: true }),
      { id: 'r', kind: 'threadResult', threadId: 's', title: 'S', text: 'found it', delivered: true },
      reply('two')
    ]
    expect(lastMessages(items, 3)).toEqual(['[reply]\none', '[sub-thread result]\nfound it', '[reply]\ntwo'])
  })

  it('clamps the requested count', () => {
    expect(readCount(0)).toBe(1)
    expect(readCount(500)).toBe(20)
    expect(readCount('3')).toBe(4)
  })
})

describe('wakePrompt', () => {
  it('joins several results and says how to follow up', () => {
    const text = wakePrompt(['A', 'B'])
    expect(text.startsWith('A\n\n---\n\nB')).toBe(true)
    expect(text).toContain('thread_send')
  })
})

describe('nestSubThreads', () => {
  it('puts each sub-thread under its parent and keeps orphans at the top level', () => {
    const rows = nestSubThreads([
      thread({ id: 'child', parent: parent({ threadId: 'root' }) }),
      thread({ id: 'other', parent: undefined }),
      thread({ id: 'root', parent: undefined }),
      thread({ id: 'grandchild', parent: parent({ threadId: 'child', depth: 2 }) }),
      thread({ id: 'orphan', parent: parent({ threadId: 'archived' }) })
    ])
    expect(rows.map(({ thread: row, depth }) => `${row.id}:${depth}`)).toEqual([
      'other:0',
      'root:0',
      'child:1',
      'grandchild:2',
      'orphan:0'
    ])
  })

  it('still lists every thread once when links form a loop', () => {
    const rows = nestSubThreads([
      thread({ id: 'a', parent: parent({ threadId: 'b' }) }),
      thread({ id: 'b', parent: parent({ threadId: 'a' }) })
    ])
    expect(rows.map(({ thread: row }) => row.id).toSorted()).toEqual(['a', 'b'])
  })
})
