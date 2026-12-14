import { i18n } from '@lingui/core'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ChatItem, SubThread, ToolItem, UserItem } from '@/features/workspace/types'
import { messages as de } from '@/locales/de/messages.po'
import { messages as en } from '@/locales/en/messages.po'
import {
  countLineChanges,
  editCounts,
  formatCost,
  formatTimer,
  ledgerTurns,
  lineTotals,
  liveSummary,
  workFolds,
  workedSummary
} from './tool-runs'
import type { TranscriptRow } from './types'

const user = (id: string, turn?: UserItem['turn']): UserItem => ({
  id,
  kind: 'user',
  text: id,
  images: [],
  messageId: null,
  fileSnapshot: { kind: 'none' },
  ...(turn && { turn })
})
const reply = (id: string): ChatItem => ({ id, kind: 'assistant', text: id })
const tool = (id: string, name = 'Bash', output: string | null = 'ok'): ToolItem => ({
  id,
  kind: 'tool',
  toolId: id,
  name,
  detail: id,
  output,
  isError: false
})
const thought = (id: string): ChatItem => ({ id, kind: 'thinking', text: 'hmm' })
const notice = (id: string, tone: 'info' | 'error' = 'info'): ChatItem => ({ id, kind: 'notice', text: id, tone })
const done = { durationMs: 96_000, status: 'done' as const, costUsd: null }

const flatRows = (items: Array<ChatItem>, subThreads: Array<SubThread> = [], isRunning = false) =>
  ledgerTurns(items, subThreads, isRunning).flatMap((turn): Array<TranscriptRow> => [
    ...(turn.prompt ? [{ kind: 'item' as const, item: turn.prompt, subThread: undefined }] : []),
    ...turn.rows
  ])

const shape = (items: Array<ChatItem>, isRunning = false) =>
  flatRows(items, [], isRunning).map((row) => {
    switch (row.kind) {
      case 'item':
        return row.item.id
      case 'run':
        return row.items.map((item) => item.id)
      case 'work':
        return { work: row.durationMs, rows: row.rows.length }
      case 'subagents':
        return 'subagents'
      case 'childThreads':
        return { childThreads: row.threadIds }
    }
  })

beforeAll(() => {
  i18n.load({ en, de })
  i18n.activate('en')
})

describe('countLineChanges', () => {
  it('counts changed lines, not shared ones', () => {
    expect(countLineChanges('a\nb\nc\n', 'a\nB\nc\nd\n')).toEqual({ added: 2, removed: 1 })
    expect(countLineChanges('', 'x\ny\n')).toEqual({ added: 2, removed: 0 })
    expect(countLineChanges('same', 'same')).toEqual({ added: 0, removed: 0 })
  })

  it('finds lines kept between two separate changes', () => {
    expect(countLineChanges('1\n2\n3\n4\n5', '0\n2\n3\n4\n6')).toEqual({ added: 2, removed: 2 })
  })

  it('leaves the counts out when an edit was too big to keep', () => {
    expect(editCounts([{ path: '/a', oldText: null, newText: null }])).toEqual({})
    expect(
      editCounts([
        { path: '/a', oldText: 'a', newText: 'b' },
        { path: '/a', oldText: '', newText: 'c\nd' }
      ])
    ).toEqual({ added: 3, removed: 1 })
  })
})

describe('ledgerTurns', () => {
  it('folds the calls between two messages into one run with thoughts inside', () => {
    expect(shape([user('p'), thought('t1'), tool('a'), tool('b'), reply('r'), tool('c')], true)).toEqual([
      'p',
      ['t1', 'a', 'b'],
      'r',
      ['c']
    ])
  })

  it('breaks a run at a notice, a question panel and a subagent card', () => {
    const items: Array<ChatItem> = [
      user('p'),
      tool('a'),
      notice('n'),
      tool('b'),
      { id: 'q', kind: 'questions', questions: [], answers: null },
      tool('c'),
      { id: 's', kind: 'subThread', subThreadId: 'sub' },
      tool('d')
    ]
    const sub = {
      id: 'sub',
      kind: 'subagent' as const,
      title: '',
      description: '',
      status: 'running' as const,
      createdAt: 0,
      items: []
    }
    expect(flatRows(items, [sub], true).map((row) => row.kind)).toEqual([
      'item',
      'run',
      'item',
      'run',
      'item',
      'run',
      'subagents',
      'run'
    ])
  })

  it('keeps a simulator call as its own card', () => {
    expect(shape([user('p'), tool('a'), tool('sim', 'mcp__mood-code__simulator_tap'), tool('b')], true)).toEqual([
      'p',
      ['a'],
      'sim',
      ['b']
    ])
  })

  it('folds a finished turn’s work under its prompt and leaves the final reply open', () => {
    expect(shape([user('p', done), tool('a'), reply('m'), tool('b'), reply('r'), notice('stopped')])).toEqual([
      'p',
      { work: 96_000, rows: 3 },
      'r',
      'stopped'
    ])
  })

  it('leaves a large in-between message open and folds the work on each side of it', () => {
    const table: ChatItem = { id: 't', kind: 'assistant', text: '| a | b |\n| --- | --- |\n| 1 | 2 |' }
    expect(shape([user('p', done), tool('a'), table, tool('b'), reply('m'), reply('r')])).toEqual([
      'p',
      { work: 96_000, rows: 1 },
      't',
      { work: null, rows: 2 },
      'r'
    ])
    expect(shape([user('p', done), table, reply('r')])).toEqual(['p', 't', 'r'])
  })

  it('never folds the running turn, a failed one or one that asked the user', () => {
    const work = [tool('a'), reply('r')]
    expect(shape([user('p'), ...work], true)).toEqual(['p', ['a'], 'r'])
    expect(shape([user('p', { ...done, status: 'failed' }), ...work])).toEqual(['p', ['a'], 'r'])
    expect(shape([user('p', done), notice('e', 'error'), ...work])).toEqual(['p', 'e', ['a'], 'r'])
    expect(shape([user('p', done), { id: 'q', kind: 'questions', questions: [], answers: ['yes'] }, ...work])).toEqual([
      'p',
      'q',
      ['a'],
      'r'
    ])
  })

  it('leaves a turn without a final reply or without work unfolded', () => {
    expect(shape([user('p', done), reply('m'), tool('a')])).toEqual(['p', 'm', ['a']])
    expect(shape([user('p', done), reply('r')])).toEqual(['p', 'r'])
  })

  it('folds older turns saved before their length was recorded', () => {
    expect(shape([user('p'), tool('a'), reply('r'), user('q'), reply('s')], true)).toEqual([
      'p',
      { work: null, rows: 1 },
      'r',
      'q',
      's'
    ])
  })

  it('keeps subagents out of a finished turn’s fold, grouped together', () => {
    const subagent = (id: string): SubThread => ({
      id,
      kind: 'subagent',
      title: id,
      description: '',
      status: 'running',
      createdAt: 0,
      items: []
    })
    const items: Array<ChatItem> = [
      user('p', done),
      tool('a'),
      { id: 's1', kind: 'subThread', subThreadId: 'x' },
      { id: 's2', kind: 'subThread', subThreadId: 'y' },
      tool('b'),
      reply('r')
    ]
    const rows = flatRows(items, [subagent('x'), subagent('y')])
    expect(rows.map((row) => row.kind)).toEqual(['item', 'work', 'subagents', 'work', 'item'])
    const group = rows.find((row) => row.kind === 'subagents')
    expect(group?.kind === 'subagents' && group.subThreads.map((sub) => sub.id)).toEqual(['x', 'y'])
  })

  it('turns thread_create calls into one sub-threads panel kept out of the fold', () => {
    const created = (id: string, child: string) =>
      tool(id, 'mcp__mood-code__thread_create', `Created sub-thread ${child} "Research" on Claude, workspace own.`)
    expect(shape([user('p', done), tool('a'), created('c1', 'x'), created('c2', 'y'), tool('b'), reply('r')])).toEqual([
      'p',
      { work: 96_000, rows: 1 },
      { childThreads: ['x', 'y'] },
      { work: null, rows: 1 },
      'r'
    ])
    expect(
      shape([user('p'), { ...tool('e', 'mcp__mood-code__thread_create', 'Refused'), isError: true }], true)
    ).toEqual(['p', ['e']])
  })

  it('tells the phone only about recorded finished turns', () => {
    const items = [user('old'), tool('a'), reply('r'), user('p', done), tool('b'), reply('s')]
    expect([...workFolds(items).entries()]).toEqual([['p', { durationMs: 96_000 }]])
  })
})

describe('ledgerTurns numbering', () => {
  it('numbers turns from the first prompt and leaves what came before unnumbered', () => {
    const turns = ledgerTurns([notice('n'), user('p', done), reply('r'), user('q'), tool('a', 'Bash', null)], [], true)
    expect(turns.map((turn) => [turn.number, turn.isRunning])).toEqual([
      [null, false],
      [1, false],
      [2, true]
    ])
    expect(turns[2]?.tools.map((item) => item.id)).toEqual(['a'])
  })
})

describe('lineTotals', () => {
  it('adds up the counted edits and is null when none were counted', () => {
    expect(
      lineTotals([
        tool('a'),
        { ...tool('b', 'Edit'), added: 3, removed: 1 },
        { ...tool('c', 'Edit'), added: 2, removed: 0 }
      ])
    ).toEqual({
      added: 5,
      removed: 1
    })
    expect(lineTotals([tool('a')])).toBeNull()
  })
})

describe('work summaries', () => {
  afterEach(() => i18n.activate('en'))

  const sentry = { ...tool('s', 'mcp__claude_ai_Sentry__search_issues'), detail: '{"query":"x"}' }
  const edit = { ...tool('e', 'Edit'), detail: '/w/a.ts' }
  const tools = [sentry, tool('ls'), tool('test'), edit]

  it('words a finished turn with its length in English', () => {
    i18n.activate('en')
    expect(workedSummary('11m 0s', tools)).toBe('Worked 11m 0s · used Sentry · ran 2 commands · changed 1 file')
    expect(workedSummary(null, [tool('a'), tool('b')])).toBe('Ran 2 commands')
    expect(workedSummary(null, [])).toBe('Show the work')
  })

  it('puts the calls still running last', () => {
    i18n.activate('en')
    expect(liveSummary([{ ...tool('r', 'Read'), detail: '/a' }, edit, tool('t', 'Bash', null)])).toBe(
      'Read 1 file · changed 1 file · running 1 command'
    )
  })

  it('words the same turn in German', () => {
    i18n.activate('de')
    expect(workedSummary('11m 0s', tools)).toBe(
      '11m 0s gearbeitet · Sentry verwendet · 2 Befehle ausgeführt · 1 Datei geändert'
    )
  })
})

describe('formatTimer and formatCost', () => {
  it('counts minutes and seconds, then hours', () => {
    expect(formatTimer(43_000)).toBe('0:43')
    expect(formatTimer(605_000)).toBe('10:05')
    expect(formatTimer(3_725_000)).toBe('1:02:05')
  })

  it('keeps four places below a cent', () => {
    expect(formatCost(0.712)).toBe('$0.71')
    expect(formatCost(0.0042)).toBe('$0.0042')
  })
})
