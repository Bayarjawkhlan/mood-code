import { describe, expect, it } from 'vitest'
import {
  codeMirrorSnippet,
  completionTrigger,
  createRecentCompletions,
  fuzzyMatch,
  keywordNames,
  matchRanges,
  orderCompletions,
  parseSnippet,
  signatureHint,
  snippetCursor,
  typedLength
} from './completion'

const trigger = (before: string, overrides: Partial<Parameters<typeof completionTrigger>[0]> = {}) =>
  completionTrigger({ explicit: false, before, triggerCharacters: ['.', '"'], inCommentOrString: false, ...overrides })

const item = (label: string, sortText = label, filterText = label) => ({ label, sortText, filterText })

const labels = (items: ReadonlyArray<{ item: { label: string } }>) => items.map((entry) => entry.item.label)

const ARRAY_METHODS = ['every', 'filter', 'at', 'findIndex', 'concat', 'find', 'copyWithin', 'entries'].map((label) =>
  item(label)
)

describe('completionTrigger', () => {
  it('opens on a trigger character of the server', () => {
    expect(trigger('["1","2"].')).toEqual({ kind: 'character', character: '.' })
  })

  it('opens from the first letter of a name', () => {
    expect(trigger('const x = f')).toEqual({ kind: 'name' })
    expect(trigger('$scope.va')).toEqual({ kind: 'name' })
  })

  it('stays closed after a space, an operator or inside a number', () => {
    expect(trigger('const x = ')).toBeNull()
    expect(trigger('a + ')).toBeNull()
    expect(trigger('const n = 12e')).toBeNull()
    expect(trigger('const n = 1')).toBeNull()
  })

  it('stays closed for names typed in comments and strings, but not for trigger characters', () => {
    expect(trigger('// fil', { inCommentOrString: true })).toBeNull()
    expect(trigger('import x from "', { inCommentOrString: true })).toEqual({ kind: 'character', character: '"' })
  })

  it('always opens when asked', () => {
    expect(trigger('   ', { explicit: true })).toEqual({ kind: 'invoked' })
  })

  it('ignores characters another server would trigger on', () => {
    expect(trigger('foo::', { triggerCharacters: ['.'] })).toBeNull()
    expect(trigger('foo:', { triggerCharacters: [':'] })).toEqual({ kind: 'character', character: ':' })
  })
})

describe('typedLength', () => {
  it('counts the name before the cursor', () => {
    expect(typedLength('items.fil')).toBe(3)
    expect(typedLength('items.')).toBe(0)
    expect(typedLength('x2')).toBe(2)
  })
})

describe('fuzzyMatch', () => {
  it('ranks a prefix as typed above one in another case', () => {
    expect(fuzzyMatch('findIndex', 'fi')?.rank).toBe(3)
    expect(fuzzyMatch('FindIndex', 'fi')?.rank).toBe(2)
  })

  it('matches word starts and camel humps', () => {
    expect(fuzzyMatch('findIndex', 'fI')).toEqual({ rank: 2, positions: [0, 1] })
    expect(fuzzyMatch('findLastIndex', 'fli')).toEqual({ rank: 1, positions: [0, 4, 8] })
    expect(fuzzyMatch('get_user_name', 'gun')).toEqual({ rank: 1, positions: [0, 4, 9] })
  })

  it('falls back to letters in order after a word start', () => {
    expect(fuzzyMatch('filter', 'fe')).toEqual({ rank: 0, positions: [0, 4] })
  })

  it('needs the first letter at a word start', () => {
    expect(fuzzyMatch('concat', 'at')).toBeNull()
    expect(fuzzyMatch('filter', 'fz')).toBeNull()
  })
})

describe('matchRanges', () => {
  it('joins adjacent positions', () => {
    expect(matchRanges([0, 1, 4])).toEqual([0, 2, 4, 5])
  })
})

describe('orderCompletions', () => {
  it('lists everything alphabetically before a letter is typed, ignoring recent items', () => {
    const recent = new Map([['every', 0]])
    expect(labels(orderCompletions(ARRAY_METHODS, '', recent))).toEqual([
      'at',
      'concat',
      'copyWithin',
      'entries',
      'every',
      'filter',
      'find',
      'findIndex'
    ])
  })

  it('keeps only matches once letters are typed', () => {
    expect(labels(orderCompletions(ARRAY_METHODS, 'fi', new Map()))).toEqual(['filter', 'find', 'findIndex'])
  })

  it('puts a better match first, then the server order', () => {
    const items = [item('fooBar', '2'), item('FooBaz', '0'), item('xfoo', '0'), item('fooQux', '1')]
    expect(labels(orderCompletions(items, 'foo', new Map()))).toEqual(['fooQux', 'fooBar', 'FooBaz'])
  })

  it('nudges recently accepted items up within the same match quality', () => {
    const recent = new Map([['findIndex', 0]])
    expect(labels(orderCompletions(ARRAY_METHODS, 'fi', recent))).toEqual(['findIndex', 'filter', 'find'])
  })

  it('matches on the filter text and highlights on the label', () => {
    const [ranked] = orderCompletions([item('foo-bar', 'a', '.foo-bar')], 'fo', new Map())
    expect(ranked).toEqual({ item: item('foo-bar', 'a', '.foo-bar'), matched: [0, 2] })
  })
})

describe('createRecentCompletions', () => {
  it('ranks the latest accepted label first, per project', () => {
    const recent = createRecentCompletions()
    recent.record('/a', 'map')
    recent.record('/a', 'filter')
    recent.record('/a', 'map')
    recent.record('/b', 'reduce')
    expect([...recent.ranks('/a')]).toEqual([
      ['map', 0],
      ['filter', 1]
    ])
    expect([...recent.ranks('/b')]).toEqual([['reduce', 0]])
    expect(recent.ranks('/c').size).toBe(0)
  })
})

describe('parseSnippet', () => {
  it('reads tab stops, placeholders and the final cursor', () => {
    expect(parseSnippet('map(${1:callbackfn})$0')).toEqual({
      text: 'map(callbackfn)',
      stops: [
        { seq: 1, from: 4, to: 14 },
        { seq: 0, from: 15, to: 15 }
      ]
    })
    expect(parseSnippet('fn($1, $2)')).toEqual({
      text: 'fn(, )',
      stops: [
        { seq: 1, from: 3, to: 3 },
        { seq: 2, from: 5, to: 5 }
      ]
    })
  })

  it('takes the first choice, variable defaults and escapes', () => {
    expect(parseSnippet('${1|let,const|} \\$x = ${TM_SELECTED_TEXT:value}\\}')).toEqual({
      text: 'let $x = value}',
      stops: [{ seq: 1, from: 0, to: 3 }]
    })
  })

  it('keeps nested placeholder text without its inner stops', () => {
    expect(parseSnippet('${1:a, ${2:b}}')).toEqual({ text: 'a, b', stops: [{ seq: 1, from: 0, to: 4 }] })
  })

  it('keeps a stray dollar as text', () => {
    expect(parseSnippet('cost $ 5')).toEqual({ text: 'cost $ 5', stops: [] })
  })
})

describe('codeMirrorSnippet', () => {
  it('writes the tab stops in CodeMirror syntax', () => {
    expect(codeMirrorSnippet(parseSnippet('map(${1:callbackfn})$0'))).toBe('map(${1:callbackfn})${0}')
  })

  it('returns null when there is nothing to tab through or it cannot be written', () => {
    expect(codeMirrorSnippet(parseSnippet('length$0'))).toBeNull()
    expect(codeMirrorSnippet(parseSnippet('"#{${1:name}}"'))).toBeNull()
  })

  it('puts the plain-text cursor on the first stop', () => {
    expect(snippetCursor(parseSnippet('fn($2, $1)$0'))).toBe(5)
    expect(snippetCursor(parseSnippet('length$0'))).toBe(6)
    expect(snippetCursor(parseSnippet('length'))).toBe(6)
  })
})

describe('signatureHint', () => {
  it('marks the active parameter by its label', () => {
    expect(
      signatureHint({
        signatures: [
          {
            label: 'slice(start?: number, end?: number): string[]',
            parameters: [{ label: 'start?: number' }, { label: 'end?: number', documentation: 'The end.' }]
          }
        ],
        activeParameter: 1
      })
    ).toEqual({
      label: 'slice(start?: number, end?: number): string[]',
      active: { from: 22, to: 34 },
      docs: 'The end.',
      index: 0,
      count: 1
    })
  })

  it('uses label offsets and the per-signature parameter', () => {
    const hint = signatureHint({
      signatures: [{ label: 'f(a)' }, { label: 'f(a, b)', parameters: [{ label: [2, 3] }], activeParameter: 0 }],
      activeSignature: 1
    })
    expect(hint).toMatchObject({ active: { from: 2, to: 3 }, index: 1, count: 2 })
  })

  it('is null without signatures', () => {
    expect(signatureHint({ signatures: [] })).toBeNull()
    expect(signatureHint(null)).toBeNull()
  })
})

describe('keywordNames', () => {
  it('keeps lowercase token names', () => {
    expect(keywordNames(['if', 'VariableName', '(', 'return', '⚠', 'if', 'x', 'macro_rules'])).toEqual([
      'if',
      'return',
      'macro_rules'
    ])
  })
})
