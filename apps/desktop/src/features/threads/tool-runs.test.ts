import { i18n } from '@lingui/core'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { toolCallInfo } from '@mood-code/protocol/tools'
import type { ChatItem, ToolItem, UserItem } from '@/features/workspace/types'
import { messages as de } from '@/locales/de/messages.po'
import { messages as en } from '@/locales/en/messages.po'
import { countLineChanges, editCounts, runSentence, transcriptRows, workFolds } from './tool-runs'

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

const shape = (items: Array<ChatItem>, isRunning = false) =>
  transcriptRows(items, [], isRunning).map((row) => {
    switch (row.kind) {
      case 'item':
        return row.item.id
      case 'run':
        return row.items.map((item) => item.id)
      case 'work':
        return { work: row.durationMs, rows: row.rows.length }
      case 'subagents':
        return 'subagents'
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

describe('transcriptRows', () => {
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
    expect(transcriptRows(items, [sub], true).map((row) => row.kind)).toEqual([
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

  it('tells the phone only about recorded finished turns', () => {
    const items = [user('old'), tool('a'), reply('r'), user('p', done), tool('b'), reply('s')]
    expect([...workFolds(items).entries()]).toEqual([['p', { durationMs: 96_000 }]])
  })
})

describe('runSentence', () => {
  afterEach(() => i18n.activate('en'))

  const calls = [
    toolCallInfo('mcp__claude_ai_Sentry__search_issues', '{"query":"x"}'),
    toolCallInfo('Bash', 'ls'),
    toolCallInfo('Bash', 'pnpm test'),
    toolCallInfo('Edit', '/w/a.ts')
  ]

  it('words one kind and a mix in English', () => {
    i18n.activate('en')
    expect(runSentence([toolCallInfo('Bash', 'a'), toolCallInfo('Bash', 'b'), toolCallInfo('Bash', 'c')])).toBe(
      'Ran 3 commands'
    )
    expect(runSentence(calls.slice(1))).toBe('Ran 2 commands and changed 1 file')
    expect(runSentence(calls)).toBe('Used Sentry, ran 2 commands and changed 1 file')
  })

  it('words the same run in German', () => {
    i18n.activate('de')
    expect(runSentence([toolCallInfo('Read', '/a')])).toBe('1 Datei gelesen')
    expect(runSentence(calls)).toBe('Sentry verwendet, 2 Befehle ausgeführt und 1 Datei geändert')
    expect(runSentence([toolCallInfo('Grep', 'a')])).toBe('Einmal gesucht')
  })
})
