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
const shape = (rows: ChatRow[]) =>
  rows.map((row) => (row.kind === 'item' ? row.id : `[${row.members.map((member) => member.id).join(' ')}]`))

describe('chatRows', () => {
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
