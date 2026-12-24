import { describe, expect, it, vi } from 'vitest'
import type { Thread } from '@/features/workspace/types'
import { parseSchedule, parseWhen } from './parse'

vi.mock('@/lib/i18n', () => ({ activateLanguage: () => {}, translate: (text: unknown) => text }))

const BROKEN = 'Broken.'
const CHOICE = {
  instanceId: 'claude:default',
  model: null,
  effort: null,
  fast: false,
  ultracode: false,
  access: 'auto'
}

// As version 7 wrote them.
const old = (patch: Record<string, unknown> = {}) => ({
  id: 's1',
  name: 'Weekday repo audit',
  description: 'Check the repo.',
  folder: '/work/cors',
  runsOn: null,
  choice: CHOICE,
  repeat: { type: 'weekdays', hour: 9, minute: 0 },
  enabled: true,
  suggestImprovements: true,
  anchorAt: 1_800_000_500_000,
  improveThreadId: null,
  unread: true,
  createdAt: 1_800_000_000_000,
  history: [
    {
      id: 'r1',
      threadId: 't1',
      dueAt: 1_800_000_400_000,
      startedAt: 1_800_000_400_100,
      endedAt: 1_800_000_450_000,
      status: 'done',
      late: true,
      reason: null,
      environmentId: null
    }
  ],
  ...patch
})

const threads = (list: Array<Partial<Thread> & { id: string }> = []) =>
  new Map(list.map((thread) => [thread.id, thread as Thread]))

const parse = (raw: unknown, known = threads()) => parseSchedule(raw, known, BROKEN)

describe('a version 7 automation', () => {
  it('keeps its id, history, next time and today’s behavior', () => {
    const schedule = parse(old())
    expect(schedule).toMatchObject({
      id: 's1',
      name: 'Weekday repo audit',
      folder: '/work/cors',
      workspace: 'checkout',
      enabled: true,
      problem: null,
      suggestImprovements: true,
      unread: true,
      triggers: [
        {
          anchorAt: 1_800_000_500_000,
          when: { type: 'schedule', repeat: { type: 'weekdays', hour: 9, minute: 0 } }
        }
      ],
      missed: { type: 'run' },
      overlap: 'skip',
      check: null,
      retries: 0,
      timeLimitMinutes: null,
      session: 'fresh',
      ifAsked: 'refuse',
      tell: 'every'
    })
    expect(schedule?.history).toEqual([
      expect.objectContaining({
        id: 'r1',
        threadId: 't1',
        status: 'done',
        late: true,
        dueAt: 1_800_000_400_000,
        endedAt: 1_800_000_450_000,
        trigger: { kind: 'schedule', triggerId: null, detail: null, url: null },
        failedTries: [],
        result: null
      })
    ])
  })

  it('turns every kind of repeat into one trigger, and manual into none', () => {
    const whenOf = (repeat: unknown) => parse(old({ repeat }))?.triggers.map((trigger) => trigger.when)
    expect(whenOf({ type: 'manual' })).toEqual([])
    expect(whenOf({ type: 'weekly', weekday: 5, hour: 10, minute: 0 })).toEqual([
      { type: 'schedule', repeat: { type: 'weekly', weekdays: [5], hour: 10, minute: 0 } }
    ])
    for (const repeat of [
      { type: 'hourly', minute: 5 },
      { type: 'daily', hour: 0, minute: 0 },
      { type: 'custom', cron: '0 9 * * 1-5' }
    ])
      expect(whenOf(repeat)).toEqual([{ type: 'schedule', repeat }])
    expect(parse(old({ repeat: { type: 'manual' } }))).toMatchObject({ enabled: true, problem: null })
  })

  it('without a folder runs in a scratch folder, as before', () => {
    expect(parse(old({ folder: null }))).toMatchObject({ folder: null, workspace: 'none' })
    expect(parse(old({ folder: 'relative/path' }))).toMatchObject({ folder: null, workspace: 'none' })
  })

  it('is kept but paused with a reason when part of it cannot be read', () => {
    for (const patch of [
      { repeat: { type: 'daily', hour: 25, minute: 0 } },
      { repeat: { type: 'weekly', weekday: 9, hour: 1, minute: 0 } },
      { repeat: { type: 'yearly' } },
      { repeat: undefined },
      { repeat: 'daily' },
      { choice: null }
    ]) {
      const schedule = parse(old(patch))
      expect(schedule).toMatchObject({ id: 's1', enabled: false, problem: BROKEN })
      expect(schedule?.history).toHaveLength(1)
    }
  })

  it('survives missing and wrong fields around it', () => {
    const bare = parse({ id: 's2', name: 'Bare', choice: CHOICE, repeat: { type: 'manual' } })
    expect(bare).toMatchObject({ enabled: false, problem: null, history: [], description: '' })
    const messy = parse(old({ history: [null, 'x', { id: 'r2' }, { id: 'r3', status: 'exploded', startedAt: 5 }] }))
    expect(messy?.history.map((run) => [run.id, run.status])).toEqual([
      ['r2', 'failed'],
      ['r3', 'failed']
    ])
    expect(parse(old({ history: 'none', anchorAt: 'soon' }))).toMatchObject({
      history: [],
      triggers: [{ anchorAt: 1_800_000_000_000 }]
    })
    for (const lost of [null, 'x', {}, { id: 's1' }]) expect(parse(lost)).toBeNull()
  })

  it('reads the same again after it was saved in the new form', () => {
    const once = parse(old())
    expect(parse(JSON.parse(JSON.stringify(once)))).toEqual(once)
  })
})

describe('runs across a restart', () => {
  const statusOf = (run: Record<string, unknown>, known = threads()) =>
    parse(old({ history: [{ id: 'r1', startedAt: 5, ...run }] }), known)?.history[0]

  it('end a running one the way its thread was restored', () => {
    const known = threads([{ id: 't1', lastTurnStatus: 'done', lastTurnEndedAt: 9 }])
    expect(statusOf({ status: 'running', threadId: 't1' }, known)).toMatchObject({ status: 'done', endedAt: 9 })
    expect(statusOf({ status: 'running', threadId: null })).toMatchObject({ status: 'stopped', endedAt: 5 })
  })

  it('keep one that waits for a usage limit, its turn or its next try', () => {
    const limited = threads([{ id: 't1', lastTurnStatus: 'failed', limit: { hitAt: 1, resetsAt: 99, resumeAt: 99 } }])
    expect(statusOf({ status: 'running', threadId: 't1' }, limited)).toMatchObject({ status: 'running', endedAt: null })
    expect(statusOf({ status: 'queued', retryAt: 77, eventId: 'e1' })).toMatchObject({
      status: 'queued',
      retryAt: 77,
      eventId: 'e1'
    })
  })
})

describe('parseWhen', () => {
  it('reads what it wrote and refuses what it cannot follow exactly', () => {
    const github = {
      type: 'github',
      event: 'pullRequestOpened',
      repos: ['rs/cors'],
      filters: [{ field: 'baseBranch', op: 'is', value: 'main' }]
    }
    expect(parseWhen(github)).toEqual(github)
    expect(parseWhen({ ...github, filters: [{ field: 'mood', op: 'is', value: 'x' }] })).toBeNull()
    expect(parseWhen({ ...github, repos: [] })).toBeNull()
    expect(parseWhen({ ...github, event: 'mentioned' })).toBeNull()
    expect(parseWhen({ type: 'schedule', repeat: { type: 'minutes', every: 1 } })).toBeNull()
    expect(parseWhen({ type: 'once', at: 'tomorrow' })).toBeNull()
    expect(parseWhen({ type: 'after', scheduleId: 's1', outcome: 'failed' })).not.toBeNull()
  })
})
