import { describe, expect, it, vi } from 'vitest'
import type { ModelChoice } from '@/features/models/types'
import { arrangeSchedules, groupByFolder } from './arrange'
import { historyEntries, statsOf } from './stats'
import { exportText, parseExport } from './transfer'
import type { Schedule, ScheduleRun } from './types'

vi.mock('@/lib/i18n', () => ({ activateLanguage: () => {}, translate: (text: unknown) => text }))

const NOW = 1_800_000_000_000
const DAY = 86_400_000

const choice = (patch: Partial<ModelChoice> = {}): ModelChoice => ({
  instanceId: 'claude:default',
  model: null,
  effort: null,
  fast: false,
  ultracode: false,
  access: 'auto',
  ...patch
})

const run = (patch: Partial<ScheduleRun>) =>
  ({ id: 'r', status: 'done', startedAt: NOW - 1000, endedAt: NOW, costUsd: null, ...patch }) as ScheduleRun

const schedule = (id: string, patch: Partial<Schedule> = {}): Schedule => ({
  id,
  name: id,
  description: '',
  folder: null,
  workspace: 'none',
  runsOn: null,
  choice: choice(),
  triggers: [],
  enabled: true,
  problem: null,
  missed: { type: 'run' },
  overlap: 'skip',
  check: null,
  retries: 0,
  timeLimitMinutes: null,
  session: 'fresh',
  ifAsked: 'refuse',
  tell: 'problems',
  suggestImprovements: false,
  improveThreadId: null,
  unread: false,
  createdAt: NOW,
  history: [],
  ...patch
})

const ids = (list: ReadonlyArray<{ id: string }>) => list.map((item) => item.id)

describe('arrangeSchedules', () => {
  const list = [
    schedule('b', { history: [run({ status: 'failed' })] }),
    schedule('a', { folder: '/work/cors', history: [run({})] }),
    schedule('c', { problem: 'Broken.' })
  ]

  it('sorts by next run, name and last result, with what needs a look first', () => {
    expect(ids(arrangeSchedules(list, '', 'next', { c: 2, b: 1 }))).toEqual(['b', 'c', 'a'])
    expect(ids(arrangeSchedules(list, '', 'name', {}))).toEqual(['a', 'b', 'c'])
    expect(ids(arrangeSchedules(list, '', 'result', {}))).toEqual(['c', 'b', 'a'])
  })

  it('finds by every word in the name, description or folder', () => {
    expect(ids(arrangeSchedules(list, ' CORS a ', 'name', {}))).toEqual(['a'])
    expect(arrangeSchedules(list, 'cors b', 'name', {})).toEqual([])
  })

  it('groups by folder with those without a project last', () => {
    const groups = groupByFolder([list[0], list[1], schedule('d', { folder: '/work/cors' })] as Array<Schedule>)
    expect(groups.map((group) => [group.name, ids(group.schedules)])).toEqual([
      ['cors', ['a', 'd']],
      [null, ['b']]
    ])
  })
})

describe('statsOf', () => {
  it('judges only finished runs of the last 30 days', () => {
    const runs = [
      run({ costUsd: 0.5, startedAt: NOW - 4000 }),
      run({ status: 'timedOut', startedAt: NOW - 2000 }),
      run({ status: 'skipped', costUsd: 9 }),
      run({ status: 'stopped' }),
      run({ status: 'failed', startedAt: NOW - 31 * DAY })
    ]
    expect(statsOf(runs, NOW)).toEqual({ runs: 2, successRate: 50, averageMs: 3000, averageCost: 0.5 })
    expect(statsOf([], NOW)).toEqual({ runs: 0, successRate: null, averageMs: null, averageCost: null })
  })
})

describe('historyEntries', () => {
  const list = [
    schedule('a', { history: [run({ id: 'a1' }), run({ id: 'a2', status: 'timedOut', startedAt: NOW - 3 * DAY })] }),
    schedule('b', { history: [run({ id: 'b1', status: 'queued', startedAt: NOW - 500 })] })
  ]
  const found = (filter: Partial<Parameters<typeof historyEntries>[1]>) =>
    historyEntries(list, { scheduleId: null, outcome: 'all', days: null, ...filter }, NOW).map(({ run: { id } }) => id)

  it('mixes all automations, newest first, and narrows by automation, outcome and time', () => {
    expect(found({})).toEqual(['b1', 'a1', 'a2'])
    expect(found({ scheduleId: 'a' })).toEqual(['a1', 'a2'])
    expect(found({ outcome: 'failed' })).toEqual(['a2'])
    expect(found({ outcome: 'going' })).toEqual(['b1'])
    expect(found({ days: 1 })).toEqual(['b1', 'a1'])
  })
})

describe('export and import', () => {
  const count = () => {
    let next = 0
    return () => `new-${++next}`
  }
  const known = new Set(['claude:default'])
  const source = schedule('one', {
    folder: '/work/cors',
    workspace: 'worktree',
    choice: choice({ access: 'full' }),
    check: { command: 'git fetch', timeoutSecs: 60 },
    history: [run({ id: 'secret-run' })],
    triggers: [
      { id: 't1', anchorAt: 5, when: { type: 'schedule', repeat: { type: 'daily', hour: 9, minute: 0 } } },
      { id: 't2', anchorAt: 5, when: { type: 'webCall' } }
    ]
  })
  const follower = schedule('two', {
    choice: choice({ instanceId: 'work-account' }),
    triggers: [
      { id: 't3', anchorAt: 5, when: { type: 'after', scheduleId: 'one', outcome: 'failed' } },
      { id: 't4', anchorAt: 5, when: { type: 'after', scheduleId: 'elsewhere', outcome: 'failed' } }
    ]
  })
  const text = exportText([
    { schedule: source, instructions: 'Do it.' },
    { schedule: follower, instructions: 'Then this.' }
  ])

  it('comes back with new ids, its links kept and without full access or history', () => {
    expect(text).not.toContain('secret-run')
    const read = parseExport(text, choice({ model: 'mine' }), known, count())
    expect(read?.map(({ id }) => id)).toEqual(['new-1', 'new-2'])
    expect(read?.[0]?.draft).toMatchObject({
      name: 'one',
      instructions: 'Do it.',
      workspace: 'worktree',
      check: { command: 'git fetch', timeoutSecs: 60 },
      choice: { instanceId: 'claude:default', access: 'auto' }
    })
    expect(read?.[0]?.draft.triggers.map((trigger) => trigger.when.type)).toEqual(['schedule', 'webCall'])
    expect(read?.[1]?.draft).toMatchObject({
      choice: { instanceId: 'claude:default', model: 'mine' },
      triggers: [{ when: { type: 'after', scheduleId: 'new-1', outcome: 'failed' } }]
    })
  })

  it('refuses other files and leaves out entries it cannot read', () => {
    for (const other of ['', 'nope', '[]', '{"automations":[]}', '{"format":"mood-code-automations"}'])
      expect(parseExport(other, choice(), known, count())).toBeNull()
    const partly = JSON.stringify({ format: 'mood-code-automations', automations: [null, { id: 'x', name: 'X' }] })
    expect(parseExport(partly, choice(), known, count())).toEqual([])
  })
})
