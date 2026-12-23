import '@/lib/test-page'
import { describe, expect, it } from 'vitest'
import type { ChatItem, SubThread, ToolItem, UserItem } from '@/features/workspace/types'
import { FIND_MATCH_LIMIT } from './constants'
import {
  escapeStep,
  filterMessages,
  findInThread,
  focusAfterClose,
  matchLine,
  pickedIndex,
  queryWords,
  replyText,
  rowWindow,
  shownItemIds,
  snippetParts,
  threadMessages
} from './find'
import { rowItemIds } from './reveal'
import { useThreadFind } from './store'
import { ledgerTurns } from './tool-runs'
import { filterTranscript, itemsOfTurns } from './utils'

const user = (id: string, text: string, extra: Partial<UserItem> = {}): UserItem => ({
  id,
  kind: 'user',
  text,
  images: [],
  messageId: null,
  fileSnapshot: { kind: 'none' },
  ...extra
})
const say = (id: string, text: string): ChatItem => ({ id, kind: 'assistant', text })
const tool = (id: string, name: string, detail: string, output: string | null, extra: Partial<ToolItem> = {}) =>
  ({ id, kind: 'tool', toolId: id, name, detail, output, isError: false, ...extra }) satisfies ToolItem

const find = (items: Array<ChatItem>, query: string, subThreads: Array<SubThread> = []) =>
  findInThread({ items, subThreads, shown: new Set(items.map((item) => item.id)), query }).matches

const hits = (text: string, query: string) =>
  snippetParts(text, queryWords(query))
    .filter((part) => part.isHit)
    .map((part) => part.text)

describe('filtering messages', () => {
  const items = [
    user('1', 'Rename the résumé column'),
    say('a', 'Renamed.'),
    user('2', 'Resume the export\nand rename the log'),
    user('3', 'Delete it', { from: { kind: 'message', threadId: 't', title: 'Tidy' } }),
    user('4', 'Look at this', { wake: true })
  ]
  const ids = (query: string, onlyMine = false) =>
    filterMessages(threadMessages(items, undefined), query, onlyMine).map((message) => message.item.id)

  it('keeps messages with every word in any case, order and accent', () => {
    expect(ids('')).toEqual(['1', '2', '3', '4'])
    expect(ids('RESUME rename')).toEqual(['1', '2'])
    expect(ids('résumé  column')).toEqual(['1'])
    expect(ids('rename delete')).toEqual([])
  })

  it('leaves out what others sent', () => {
    expect(ids('', true)).toEqual(['1', '2'])
  })

  it('gives each message the last reply of its turn', () => {
    expect(threadMessages([...items.slice(0, 2), say('b', 'Done.')], undefined)[0]?.reply).toBe('Done.')
  })

  it('names who sent a message', () => {
    const request = {
      source: 'github',
      requestId: null,
      requester: 'mira',
      asker: 'asker',
      access: 'supervised',
      reference: '#1',
      url: null,
      text: 'fix it',
      trigger: null,
      reply: true
    } satisfies UserItem['request']
    const senders = (list: Array<UserItem>, thread?: Parameters<typeof threadMessages>[1]) =>
      threadMessages(list, thread).map(({ sender, isMine }) => [sender?.kind ?? null, isMine])
    expect(senders(items.filter((item) => item.kind === 'user'))).toEqual([
      [null, true],
      [null, true],
      ['thread', false],
      ['results', false]
    ])
    expect(senders([user('1', 'x', { request }), user('2', 'x', { request: { ...request, asker: 'owner' } })])).toEqual(
      [
        ['request', false],
        ['request', true]
      ]
    )
    expect(senders([user('1', 'Tidy'), user('2', 'And this')], { schedule: { scheduleId: 's', role: 'run' } })).toEqual(
      [
        ['automation', false],
        [null, true]
      ]
    )
  })
})

describe('finding in a thread', () => {
  it('looks at replies, tool calls, their output, thoughts and questions', () => {
    const items: Array<ChatItem> = [
      user('u', 'nothing'),
      { id: 't', kind: 'thinking', text: 'the lantern is off' },
      tool('b', 'Bash', 'grep lantern notes.md', 'one\ntwo lantern\nthree lantern'),
      say('a', 'A **lantern** in `lantern.ts`'),
      {
        id: 'q',
        kind: 'questions',
        questions: [{ header: 'Light', question: 'Which lantern?' }],
        answers: ['The old lantern']
      }
    ]
    expect(find(items, 'lantern').map(({ rowId, part, line }) => `${rowId}:${part}:${line}`)).toEqual([
      't:text:0',
      'b:text:0',
      'b:output:1',
      'b:output:2',
      'a:text:0',
      'q:text:1',
      'q:text:2'
    ])
    const [, call, output] = find(items, 'lantern')
    expect(call && matchLine(call)).toBe('grep lantern notes.md')
    expect(output && matchLine(output)).toBe('two lantern')
    expect(find(items, 'bash').map((match) => match.place)).toEqual([{ kind: 'tool', name: 'Bash' }])
  })

  it('puts the words side by side first, then on one line, then apart, each in the order of the thread', () => {
    const items = [
      say('apart', 'the ledger\nis an export'),
      say('line', 'export the new ledger'),
      say('near', 'write the ledger export'),
      say('one', 'only the ledger'),
      say('near2', 'Ledger export again')
    ]
    expect(find(items, 'ledger  export').map((match) => match.rowId)).toEqual(['near', 'near2', 'line', 'apart'])
  })

  it('finds only the lines an edit changed', () => {
    const edits = [{ path: 'a.ts', oldText: 'const a = 1\nconst b = 2', newText: 'const a = 1\nconst c = 3' }]
    const items = [tool('e', 'Edit', 'a.ts', 'ok', { edits })]
    expect(find(items, 'const').map(matchLine)).toEqual(['const c = 3', 'const b = 2'])
  })

  it('says what the tool call setting hides', () => {
    const items = [user('u', 'go'), tool('b', 'Bash', 'ls lantern', 'ok'), say('a', 'lantern')]
    const { matches } = findInThread({
      items,
      subThreads: [],
      shown: shownItemIds(items, 'hideSuccessful'),
      query: 'lantern'
    })
    expect(matches.map(({ rowId, isHidden }) => [rowId, isHidden])).toEqual([
      ['b', true],
      ['a', false]
    ])
  })

  it('leads to the line of a subagent in its group', () => {
    const sub: SubThread = {
      id: 's1',
      kind: 'subagent',
      title: 'Read',
      description: 'Find a lantern',
      status: 'done',
      items: [],
      createdAt: 0
    }
    const [match] = find([{ id: 'x', kind: 'subThread', subThreadId: 's1' }], 'lantern', [sub])
    expect(match).toMatchObject({ itemId: 'x', rowId: 's1', place: { kind: 'subagent' } })
  })

  it('stops at a limit and says so', () => {
    const items = [tool('b', 'Bash', 'x', Array.from({ length: FIND_MATCH_LIMIT + 1 }, () => 'hit').join('\n'))]
    const found = findInThread({ items, subThreads: [], shown: new Set(), query: 'hit' })
    expect([found.matches.length, found.isCut]).toEqual([FIND_MATCH_LIMIT, true])
  })

  it('reads a reply as it shows, and code as it is', () => {
    expect(
      replyText('# A **bold** [link](https://x.y) and `__init__`\n- _it_ snake_case\n```py\n__name__ * 2\n```')
    ).toBe('A bold link and __init__\nit snake_case\n\n__name__ * 2\n')
  })
})

it('leaves out the turns a chat does not show', () => {
  const items = [say('lead', 'x'), user('1', 'mine'), say('a', 'x'), user('2', 'theirs'), say('b', 'x')]
  const shown = itemsOfTurns(items, (prompt) => prompt?.text === 'mine')
  expect(shown.map((item) => item.id)).toEqual(['1', 'a'])
})

describe('snippets', () => {
  it('marks the original letters under a folded search', () => {
    expect(hits('Le Café, CAFE\u0301 et ΣΟΦΟΣ', 'cafe σοφος')).toEqual(['Café', 'CAFE\u0301', 'ΣΟΦΟΣ'])
    expect(hits('Дүрэм Йод', 'иод')).toEqual(['Йод'])
  })

  it('cuts a long text before a hit far into it', () => {
    const parts = snippetParts(`${'word '.repeat(60)}needle and more`, ['needle'])
    expect(parts[0]?.text.startsWith('…')).toBe(true)
    expect(parts.map((part) => part.text).join('')).toContain('needle and more')
    expect(parts[0]?.text.length).toBeLessThan(44)
  })
})

describe('opening what a jump goes to', () => {
  const record = { durationMs: 1000, status: 'done', costUsd: null } as const
  const items = [
    user('u', 'go', { turn: record }),
    tool('b1', 'Bash', 'ls', 'ok'),
    tool('b2', 'Bash', 'pwd', 'ok'),
    say('a', 'done')
  ]

  it('finds the fold that holds a tool call', () => {
    const [work] = ledgerTurns(items, [], false)[0]?.rows ?? []
    expect(work?.kind).toBe('work')
    expect(work && rowItemIds(work)).toEqual(['b1', 'b2'])
  })

  it('shows the one hidden call it went to', () => {
    expect(filterTranscript(items, 'hideSuccessful', 'b2').map((item) => item.id)).toEqual(['u', 'b2', 'a'])
    expect(filterTranscript(items, 'finalOnly', 'b1').map((item) => item.id)).toEqual(['u', 'b1', 'a'])
  })

  it('tells two jumps to one place apart, and forgets them with the chat', () => {
    const { jump, open, leave } = useThreadFind.getState()
    const target = { chatId: 't', itemId: 'b1', rowId: 'b1', part: 'output', query: 'ok', line: 'ok' } as const
    open('t', 'everything')
    jump(target)
    const first = useThreadFind.getState().target?.at
    jump(target)
    expect(useThreadFind.getState().target?.at).not.toBe(first)
    leave('t')
    expect(useThreadFind.getState()).toMatchObject({ panels: {}, target: null })
  })
})

describe('the list', () => {
  const entries = [1, 4, 9].map((index) => ({ id: `e${index}`, index, rank: 0 }))

  it('starts at the place being read and keeps its pick while it grows', () => {
    expect(pickedIndex(entries, null, 3)).toBe(1)
    expect(pickedIndex(entries, null, 20)).toBe(2)
    expect(pickedIndex([...entries, { id: 'e12', index: 12, rank: 0 }], 'e4', 0)).toBe(1)
    expect(pickedIndex(entries, 'gone', 5)).toBe(2)
    expect(pickedIndex([], 'e4', 0)).toBe(-1)
    expect(pickedIndex([...entries, { id: 'far', index: 30, rank: 2 }], null, 20)).toBe(2)
  })

  it('builds only the rows in view, around a taller picked one', () => {
    const { from, to, topOf, height } = rowWindow(2000, 28, { index: 100, height: 90 }, 2800, 280)
    expect(height).toBe(2000 * 28 + 62)
    expect([topOf(100), topOf(101)]).toEqual([2800, 2890])
    expect(from).toBeLessThanOrEqual(100)
    expect(to).toBeGreaterThan(107)
    expect(to - from).toBeLessThan(25)
  })
})

describe('Escape', () => {
  it('clears the text first, then closes', () => {
    expect(escapeStep('ledger')).toBe('clear')
    expect(escapeStep('')).toBe('close')
  })

  it('gives the focus back to where it was, or to the composer', () => {
    const element = (isConnected: boolean) => ({ isConnected, focus: () => undefined })
    const [opener, body, composer] = [element(true), element(true), element(true)]
    expect(focusAfterClose(opener, body, composer)).toBe(opener)
    expect(focusAfterClose(body, body, composer)).toBe(composer)
    expect(focusAfterClose(element(false), body, composer)).toBe(composer)
    expect(focusAfterClose(null, body, null)).toBe(null)
  })
})
