import { describe, expect, it } from 'vitest'
import type { ChatItem, Thread } from '@/features/workspace/types'
import { inboxCount, inboxOf, inboxReason, replyLine } from './sections'

const NOW = 1_800_000_000_000

const thread = (patch: Partial<Thread> = {}): Thread => ({
  id: 't1',
  projectId: null,
  scratchPath: null,
  title: 'Thread',
  agent: 'claude',
  externalId: null,
  pendingStart: null,
  createdAt: NOW - 10_000,
  updatedAt: NOW - 10_000,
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
  ...patch
})

const assistant = (text: string): ChatItem => ({ id: text, kind: 'assistant', text })

describe('inboxReason', () => {
  it('puts a waiting approval or question first, even on a running or settled thread', () => {
    expect(inboxReason(thread({ turnStartedAt: NOW }), 1, 0, NOW)).toBe('approval')
    expect(inboxReason(thread({ settledAt: NOW }), 0, 2, NOW)).toBe('question')
  })

  it('shows a running turn as working', () => {
    expect(inboxReason(thread({ turnStartedAt: NOW, unread: true }), 0, 0, NOW)).toBe('running')
  })

  it('shows an unread finished turn, a failed one as needing you', () => {
    expect(inboxReason(thread({ unread: true, lastTurnStatus: 'done' }), 0, 0, NOW)).toBe('done')
    expect(inboxReason(thread({ unread: true, lastTurnStatus: 'failed' }), 0, 0, NOW)).toBe('failed')
  })

  it('leaves out read, snoozed, settled, archived and schedule chat threads', () => {
    expect(inboxReason(thread({ lastTurnStatus: 'done' }), 0, 0, NOW)).toBeNull()
    expect(inboxReason(thread({ unread: true, snoozedUntil: NOW + 1 }), 0, 0, NOW)).toBeNull()
    expect(inboxReason(thread({ unread: true, snoozedUntil: NOW - 1 }), 0, 0, NOW)).toBe('done')
    expect(inboxReason(thread({ unread: true, settledAt: NOW }), 0, 0, NOW)).toBeNull()
    expect(inboxReason(thread({ archivedAt: NOW }), 1, 0, NOW)).toBeNull()
    const chat = thread({ unread: true, schedule: { scheduleId: 's1', role: 'chat' } })
    expect(inboxReason(chat, 0, 0, NOW)).toBeNull()
  })
})

describe('inboxOf', () => {
  it('sorts each section by latest activity and counts needs you plus unread', () => {
    const threads = [
      thread({ id: 'old', unread: true, lastTurnEndedAt: NOW - 5000 }),
      thread({ id: 'new', unread: true, lastTurnEndedAt: NOW - 1000 }),
      thread({ id: 'asks' }),
      thread({ id: 'runs', turnStartedAt: NOW }),
      thread({ id: 'read' })
    ]
    const inbox = inboxOf(threads, { asks: [{}] }, {}, NOW)
    expect(inbox.needsYou.map((entry) => entry.thread.id)).toEqual(['asks'])
    expect(inbox.working.map((entry) => entry.thread.id)).toEqual(['runs'])
    expect(inbox.unread.map((entry) => entry.thread.id)).toEqual(['new', 'old'])
    expect(inboxCount(inbox)).toBe(3)
  })
})

describe('replyLine', () => {
  it('takes the last meaningful line of the last reply', () => {
    const items = [
      assistant('First reply'),
      { id: 'n', kind: 'notice', text: 'Worked 2m', tone: 'info' } satisfies ChatItem
    ]
    expect(replyLine([...items, assistant('Done.\n\n- Tests pass\n```\n')])).toBe('Tests pass')
  })

  it('is null without a reply', () => {
    expect(replyLine([])).toBeNull()
    expect(replyLine([assistant('  \n```')])).toBeNull()
  })

  it('clips a long line', () => {
    const line = replyLine([assistant('x'.repeat(500))])
    expect(line?.length).toBe(200)
    expect(line?.endsWith('…')).toBe(true)
  })
})
