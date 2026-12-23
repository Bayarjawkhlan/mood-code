import { describe, expect, it } from 'vitest'
import type { ChatItem, ProjectId, Thread } from '@/features/workspace/types'
import {
  entryAfter,
  inboxCount,
  inboxOf,
  inboxReason,
  inboxSummary,
  lastReply,
  lastTurnTools,
  replyLine,
  runningTool,
  scopedInbox,
  selectedEntry,
  turnCount,
  waitingProjects
} from './sections'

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

  it('leaves out read, snoozed, settled, archived and hidden improve threads', () => {
    expect(inboxReason(thread({ lastTurnStatus: 'done' }), 0, 0, NOW)).toBeNull()
    expect(inboxReason(thread({ unread: true, snoozedUntil: NOW + 1 }), 0, 0, NOW)).toBeNull()
    expect(inboxReason(thread({ unread: true, snoozedUntil: NOW - 1 }), 0, 0, NOW)).toBe('done')
    expect(inboxReason(thread({ unread: true, settledAt: NOW }), 0, 0, NOW)).toBeNull()
    expect(inboxReason(thread({ archivedAt: NOW }), 1, 0, NOW)).toBeNull()
    const improve = thread({ turnStartedAt: NOW, schedule: { scheduleId: 's1', role: 'improve' } })
    expect(inboxReason(improve, 1, 0, NOW)).toBeNull()
  })

  it('lists a schedule run only while it needs the user', () => {
    const run = (patch: Partial<Thread>) => thread({ schedule: { scheduleId: 's1', role: 'run' }, ...patch })
    expect(inboxReason(run({ turnStartedAt: NOW }), 0, 0, NOW)).toBeNull()
    expect(inboxReason(run({ turnStartedAt: NOW }), 1, 0, NOW)).toBe('approval')
    expect(inboxReason(run({ turnStartedAt: NOW }), 0, 1, NOW)).toBe('question')
    expect(inboxReason(run({ unread: true, lastTurnStatus: 'done' }), 0, 0, NOW)).toBeNull()
    expect(inboxReason(run({ unread: true, lastTurnStatus: 'failed', settledAt: NOW }), 0, 0, NOW)).toBe('failed')
    expect(inboxReason(run({ lastTurnStatus: 'failed' }), 0, 0, NOW)).toBeNull()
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

describe('the thread of a job', () => {
  const reasonOf = (patch: Partial<Thread>, job?: 'needsYou' | 'quiet', questions = {}) => {
    const inbox = inboxOf([thread(patch)], {}, questions, NOW, job && new Map([['t1', job]]))
    return Object.values(inbox).flatMap((entries) => entries.map(({ reason }) => reason))
  }
  const ended = { unread: true, lastTurnStatus: 'done', lastTurnEndedAt: NOW - 1 } as const

  it('is listed once, by what the job needs', () => {
    expect(reasonOf(ended)).toEqual(['done'])
    expect(reasonOf(ended, 'needsYou')).toEqual(['job'])
    expect(reasonOf({ ...ended, unread: false }, 'needsYou')).toEqual(['job'])
    expect(reasonOf({ ...ended, lastTurnStatus: 'failed' }, 'needsYou')).toEqual(['failed'])
    expect(reasonOf({ turnStartedAt: NOW }, 'needsYou', { t1: [{}] })).toEqual(['question'])
  })

  it('is no news between two turns', () => {
    expect(reasonOf(ended, 'quiet')).toEqual([])
    expect(reasonOf({ turnStartedAt: NOW }, 'quiet')).toEqual(['running'])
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

const tool = (id: string, output: string | null): ChatItem => ({
  id,
  kind: 'tool',
  toolId: null,
  name: 'Bash',
  detail: id,
  output,
  isError: false
})

const prompt = (id: string): ChatItem => ({
  id,
  kind: 'user',
  text: id,
  images: [],
  messageId: null,
  fileSnapshot: { kind: 'none' }
})

const sample = () =>
  inboxOf(
    [
      thread({ id: 'asks', projectId: 'p1' as ProjectId, lastTurnEndedAt: NOW - 1000 }),
      thread({ id: 'remote', projectId: 'p2' as ProjectId, environmentId: 'mini', turnStartedAt: NOW }),
      thread({ id: 'done', projectId: 'p1' as ProjectId, unread: true, lastTurnEndedAt: NOW - 2000 })
    ],
    { asks: [{}] },
    {},
    NOW
  )

describe('scopedInbox', () => {
  it('keeps everything everywhere and one computer’s threads otherwise', () => {
    const inbox = sample()
    expect(scopedInbox(inbox, { kind: 'everywhere' })).toBe(inbox)
    const mac = scopedInbox(inbox, { kind: 'computer', environmentId: null })
    expect(mac.needsYou.map((entry) => entry.thread.id)).toEqual(['asks'])
    expect(mac.working).toEqual([])
    const mini = scopedInbox(inbox, { kind: 'computer', environmentId: 'mini' })
    expect(mini.working.map((entry) => entry.thread.id)).toEqual(['remote'])
    expect(mini.unread).toEqual([])
  })
})

describe('inboxSummary', () => {
  it('counts threads, distinct projects and computers', () => {
    expect(inboxSummary(sample())).toEqual({ threads: 3, projects: 2, computers: 2 })
  })
})

describe('selectedEntry', () => {
  it('keeps a listed selection and falls back to the first thread that needs you', () => {
    const inbox = sample()
    expect(selectedEntry(inbox, 'done')?.thread.id).toBe('done')
    expect(selectedEntry(inbox, 'gone')?.thread.id).toBe('asks')
    expect(selectedEntry(inboxOf([], {}, {}, NOW), null)).toBeNull()
  })
})

describe('entryAfter', () => {
  it('steps through the sections in order and stops at either end', () => {
    const inbox = sample()
    expect(entryAfter(inbox, 'asks', 1)?.thread.id).toBe('remote')
    expect(entryAfter(inbox, 'remote', 1)?.thread.id).toBe('done')
    expect(entryAfter(inbox, 'done', 1)?.thread.id).toBe('done')
    expect(entryAfter(inbox, 'asks', -1)?.thread.id).toBe('asks')
    expect(entryAfter(inbox, null, 1)?.thread.id).toBe('asks')
  })
})

describe('turn helpers', () => {
  const items = [prompt('one'), tool('a', 'ok'), assistant('First'), prompt('two'), tool('b', 'ok'), tool('c', null)]

  it('reads the last turn’s tools and the call still running', () => {
    expect(lastTurnTools(items).map((item) => item.id)).toEqual(['b', 'c'])
    expect(runningTool(items)?.id).toBe('c')
    expect(runningTool(items.slice(0, 5))).toBeNull()
  })

  it('counts prompts and finds the last reply', () => {
    expect(turnCount(items)).toBe(2)
    expect(lastReply(items)).toBe('First')
    expect(lastReply([assistant('  ')])).toBeNull()
  })
})

describe('waitingProjects', () => {
  it('names the asked projects with a thread that needs you, in their own order', () => {
    const [p, q, r] = ['p', 'q', 'r'] as Array<ProjectId>
    const threads = [
      thread({ id: 'a', projectId: q }),
      thread({ id: 'b', projectId: p, unread: true, lastTurnStatus: 'failed' }),
      thread({ id: 'c', projectId: r, unread: true, lastTurnStatus: 'done' })
    ]
    const approvals = { a: [{}] } as unknown as Parameters<typeof waitingProjects>[2]
    expect(waitingProjects(['p', 'q', 'r'], threads, approvals, {}, NOW)).toEqual(['p', 'q'])
    expect(waitingProjects(['r'], threads, approvals, {}, NOW)).toEqual([])
  })
})
