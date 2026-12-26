import type { ChatItemView, SubThreadStatus, SubThreadView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import {
  type ChatRow,
  type SubagentItem,
  chatRows,
  firstTurnSubagentIndex,
  subagentCounts,
  subagentElapsed,
  subagentGroupElapsed
} from './utils'

const user = (id: string): ChatItemView => ({ kind: 'user', id, text: '', imageCount: 0 })
const reply = (id: string): ChatItemView => ({ kind: 'assistant', id, text: '' })
const sub = (id: string, status: SubThreadStatus = 'running', subKind: 'subagent' | 'side' = 'subagent') =>
  ({ kind: 'subThread', id, subThreadId: id, subKind, title: id, status }) satisfies SubagentItem
const view = (id: string, createdAt: number, endedAt: number | null): SubThreadView => ({
  id,
  kind: 'subagent',
  title: id,
  description: '',
  status: endedAt === null ? 'running' : 'done',
  createdAt,
  endedAt
})
const tool = (id: string, output: string | null = 'ok'): ChatItemView => ({
  kind: 'tool',
  id,
  name: 'Bash',
  detail: id,
  output,
  outputTruncated: false,
  isError: false
})
const thought = (id: string): ChatItemView => ({ kind: 'thinking', id, text: 'hmm' })
const folded = (id: string, durationMs?: number): ChatItemView => ({
  kind: 'user',
  id,
  text: '',
  imageCount: 0,
  workFold: { durationMs: durationMs ?? null }
})
const shape = (rows: ChatRow[]): unknown[] =>
  rows.map((row) => {
    switch (row.kind) {
      case 'item':
        return row.id
      case 'subagents':
        return `[${row.members.map((member) => member.id).join(' ')}]`
      case 'run':
        return `(${row.items.map((item) => item.id).join(' ')})`
      case 'work':
        return { work: row.durationMs, rows: shape(row.rows) }
      case 'changes':
        return { changed: row.changes.files }
    }
  })

describe('chatRows', () => {
  it('puts a card under the turn that changed files, and none for a turn that changed nothing', () => {
    const changed = (id: string, files: number): ChatItemView => ({
      kind: 'user',
      id,
      text: '',
      imageCount: 0,
      turnChanges: { turn: 1, files, added: 1, removed: 0 }
    })
    const rows = chatRows([reply('c'), user('u3'), reply('b'), changed('u2', 0), reply('a'), changed('u1', 5)])
    expect(shape(rows)).toEqual(['c', 'u3', 'b', 'u2', { changed: 5 }, 'a', 'u1'])
    expect(rows[4]?.id).toBe('changes-u1')
  })

  it('folds consecutive subagents into one group keyed by the oldest, members oldest first', () => {
    const rows = chatRows([reply('a'), sub('s3'), sub('s2'), sub('s1'), user('u')])
    expect(shape(rows)).toEqual(['a', '[s1 s2 s3]', 'u'])
    expect(rows[1]?.id).toBe('s1')
  })

  it('keeps a lone subagent and side threads as plain rows', () => {
    expect(shape(chatRows([sub('s1'), reply('a'), sub('x', 'done', 'side'), sub('y', 'done', 'side')]))).toEqual([
      's1',
      'a',
      'x',
      'y'
    ])
  })

  it('splits subagents separated by other items or a prompt', () => {
    expect(shape(chatRows([sub('s4'), sub('s3'), user('u2'), sub('s2'), sub('s1')]))).toEqual([
      '[s3 s4]',
      'u2',
      '[s1 s2]'
    ])
  })
})

describe('chatRows runs and work folds', () => {
  it('folds the calls and thoughts between two messages into one run keyed by its oldest', () => {
    const rows = chatRows([reply('a2'), tool('t3'), thought('th'), tool('t1'), reply('a1'), user('u')])
    expect(shape(rows)).toEqual(['a2', '(t1 th t3)', 'a1', 'u'])
    expect(rows[1]?.id).toBe('t1')
  })

  it('keeps a lone call as a run of one and breaks runs at subagents and notices', () => {
    const note: ChatItemView = { kind: 'notice', id: 'n', text: 'n', tone: 'info' }
    expect(shape(chatRows([tool('t3'), note, tool('t2'), sub('s1'), tool('t1'), user('u')]))).toEqual([
      '(t3)',
      'n',
      '(t2)',
      's1',
      '(t1)',
      'u'
    ])
  })

  it('folds a marked turn under its prompt and leaves the final reply open', () => {
    const rows = chatRows([reply('a2'), tool('t2'), tool('t1'), reply('a1'), thought('th'), folded('u', 96_000)])
    expect(shape(rows)).toEqual(['a2', { work: 96_000, rows: ['(th)', 'a1', '(t1 t2)'] }, 'u'])
    expect(rows[1]?.id).toBe('work-u')
  })

  it('leaves a large in-between message open and folds the work on each side of it', () => {
    const table: ChatItemView = { kind: 'assistant', id: 'big', text: '| a | b |\n| --- | --- |\n| 1 | 2 |' }
    const rows = chatRows([reply('a2'), tool('t2'), table, tool('t1'), folded('u', 96_000)])
    expect(shape(rows)).toEqual(['a2', { work: null, rows: ['(t2)'] }, 'big', { work: 96_000, rows: ['(t1)'] }, 'u'])
    expect(rows.map((row) => row.id)).toEqual(['a2', 'work-t2', 'big', 'work-u', 'u'])
  })

  it('folds a turn saved before its length was recorded without a duration', () => {
    expect(shape(chatRows([reply('a'), tool('t'), folded('u')]))).toEqual(['a', { work: null, rows: ['(t)'] }, 'u'])
  })

  it('leaves unmarked turns and turns whose prompt is not loaded yet open', () => {
    expect(shape(chatRows([reply('a2'), tool('t2'), user('u2'), reply('a1'), tool('t1')]))).toEqual([
      'a2',
      '(t2)',
      'u2',
      'a1',
      '(t1)'
    ])
  })
})

describe('firstTurnSubagentIndex', () => {
  it('finds the oldest subagent row of the current turn', () => {
    const rows = chatRows([reply('a2'), sub('s3'), reply('a1'), sub('s2'), sub('s1'), user('u2'), sub('old')])
    expect(firstTurnSubagentIndex(rows)).toBe(3)
  })

  it('skips side chats and earlier turns', () => {
    const rows = chatRows([sub('side', 'running', 'side'), reply('a'), user('u'), sub('old')])
    expect(firstTurnSubagentIndex(rows)).toBeNull()
  })

  it('is null for an empty transcript', () => {
    expect(firstTurnSubagentIndex([])).toBeNull()
  })
})

describe('subagentCounts', () => {
  it('counts working, done, failed, stopped in that order and drops empty ones', () => {
    const members = [sub('a', 'done'), sub('b', 'failed'), sub('c'), sub('d', 'done'), sub('e')]
    expect(subagentCounts(members)).toEqual([
      { status: 'running', count: 2 },
      { status: 'done', count: 2 },
      { status: 'failed', count: 1 }
    ])
  })
})

describe('subagentElapsed', () => {
  it('runs live while working and is fixed once ended', () => {
    expect(subagentElapsed('running', view('a', 1000, null), 5000)).toBe(4000)
    expect(subagentElapsed('done', view('a', 1000, 3000), 9000)).toBe(2000)
  })

  it('is unknown without times or an end', () => {
    expect(subagentElapsed('running', undefined, 5000)).toBeNull()
    expect(subagentElapsed('done', view('a', 1000, null), 5000)).toBeNull()
  })
})

describe('subagentGroupElapsed', () => {
  const views = new Map([
    ['a', view('a', 1000, 4000)],
    ['b', view('b', 2000, 6000)]
  ])

  it('spans the earliest start to the latest end', () => {
    expect(subagentGroupElapsed([sub('a', 'done'), sub('b', 'done')], views, 9000)).toBe(5000)
  })

  it('runs to now while any member works', () => {
    expect(subagentGroupElapsed([sub('a', 'done'), sub('b')], views, 9000)).toBe(8000)
  })

  it('is unknown when a member has no times', () => {
    expect(subagentGroupElapsed([sub('a', 'done'), sub('c', 'done')], views, 9000)).toBeNull()
  })
})
