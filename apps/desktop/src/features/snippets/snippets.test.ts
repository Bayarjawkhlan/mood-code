import '@/lib/page-stub'
import { history, undo } from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'
import { EditorSelection, EditorState } from '@codemirror/state'
import type { StateCommand, TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { matchingSnippets, readSnippetFile, snippetFileText, withImported } from './library'
import { parseSnippet, variablesIn } from './parse'
import { resolveSnippet, transformed } from './resolve'
import { insertSnippet, leaveSnippet, moveInSnippet, snippetSessions } from './session'
import type { UserSnippet } from './types'

const VARIABLES: Record<string, string> = {
  TM_FILENAME: 'cart-item.test.ts',
  TM_FILENAME_BASE: 'cart-item.test',
  TM_SELECTED_TEXT: 'a()\n    b()\n  c()',
  CLIPBOARD: ''
}

// `‹1:text›` marks a stop.
const resolved = (body: string, base = '', unit = '  ') => {
  const { text, stops } = resolveSnippet(parseSnippet(body), { base, unit, variable: (name) => VARIABLES[name] })
  const marks = stops.flatMap(({ number, from, to, order }) => [
    { at: from, rank: order, text: `‹${number}:` },
    { at: to, rank: from === to ? order + 0.5 : -order - 1, text: '›' }
  ])
  return marks
    .toSorted((a, b) => b.at - a.at || b.rank - a.rank)
    .reduce((shown, mark) => shown.slice(0, mark.at) + mark.text + shown.slice(mark.at), text)
}

describe('snippet syntax', () => {
  it.each([
    ['for $1 of ${2:list}$0;', 'for ‹1:› of ‹2:list›‹0:›;'],
    ['${1:i} < $1', '‹1:i› < ‹1:i›‹0:›'],
    ['${1|let,const\\, x|} y', '‹1:let› y‹0:›'],
    ['${1:a ${2:b}}', '‹1:a ‹2:b››‹0:›'],
    ['cost \\$5 \\} $ {x} ${', 'cost $5 } $ {x} ${‹0:›'],
    ['${TM_FILENAME} ${CLIPBOARD:none} ${TM_FILENAME:x}', 'cart-item.test.ts none cart-item.test.ts‹0:›'],
    ['$unknown$1', '‹2:unknown›‹1:›‹0:›'],
    ['${TM_FILENAME_BASE/(.*)\\.test$/${1:/pascalcase}/}', 'CartItem‹0:›'],
    ['${TM_FILENAME/(x)?.*/${1:+yes}${1:-no}${1:?a:b}/}', 'nob‹0:›']
  ])('%s', (body, expected) => expect(resolved(body)).toBe(expected))

  it('takes the indentation of the line and of the file', () => {
    expect(resolved('if (a) {\n\t$0\n}', '  ', '    ')).toBe('if (a) {\n      ‹0:›\n  }')
    expect(resolved('a\r\n\tb$0', '\t', '\t')).toBe('a\n\t\tb‹0:›')
    expect(resolved('try {\n\t$TM_SELECTED_TEXT\n}$0', '  ')).toBe('try {\n    a()\n      b()\n    c()\n  }‹0:›')
  })

  it('names the variables it needs, in placeholders too', () =>
    expect(variablesIn(parseSnippet('${1:${CLIPBOARD:$TM_FILENAME}}'))).toEqual(['CLIPBOARD', 'TM_FILENAME']))

  it('does not hang on a pattern or on placeholders made to', () => {
    const evil = { pattern: '^(a+)+$', flags: '', format: [] }
    expect(transformed(`${'a'.repeat(60)}!`, evil)).toBe(`${'a'.repeat(60)}!`)
    const doubling = Array.from({ length: 40 }, (_, index) => `\${${index + 1}:$${index + 2}$${index + 2}}`).join('')
    expect(
      resolveSnippet(parseSnippet(doubling), { base: '', unit: '', variable: () => '' }).stops.length
    ).toBeLessThan(5000)
  })
})

const editorWith = (text: string) => {
  const parts = text.split('|')
  const cursors = parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('').length)
  const view = {
    composing: false,
    state: EditorState.create({
      doc: parts.join(''),
      selection: EditorSelection.create(cursors.map((at) => EditorSelection.cursor(at))),
      extensions: [snippetSessions, history(), EditorState.allowMultipleSelections.of(true), indentUnit.of('  ')]
    }),
    dispatch: (spec: TransactionSpec) => {
      view.state = view.state.update(spec).state
    }
  }
  const run = (command: StateCommand) =>
    command({ state: view.state, dispatch: (transaction) => (view.state = transaction.state) })
  return {
    insert: (snippet: string) =>
      insertSnippet(view as unknown as EditorView, {
        snippet,
        targets: view.state.selection.ranges,
        variable: (name, _target, index) => (name === 'CURSOR_INDEX' ? String(index) : undefined)
      }),
    type: (typed: string) => view.dispatch({ ...view.state.replaceSelection(typed), userEvent: 'input.type' }),
    next: () => moveInSnippet(1)(view as unknown as EditorView),
    previous: () => moveInSnippet(-1)(view as unknown as EditorView),
    leave: () => leaveSnippet(view as unknown as EditorView),
    replaceAll: (insert: string) =>
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert }, selection: { anchor: insert.length } }),
    select: (at: number) => view.dispatch({ selection: { anchor: at } }),
    undo: () => run(undo),
    shown: () => {
      let shown = ''
      let at = 0
      for (const { from, to } of view.state.selection.ranges) {
        shown += `${view.state.sliceDoc(at, from)}${from === to ? '|' : `[${view.state.sliceDoc(from, to)}]`}`
        at = to
      }
      return shown + view.state.sliceDoc(at)
    }
  }
}

describe('tab stops', () => {
  it('goes through them, forward and back, and then leaves Tab to the editor', () => {
    const editor = editorWith('  |')
    editor.insert('for (const ${1:item} of ${2:list}) {\n\t$0\n}')
    expect(editor.shown()).toBe('  for (const [item] of list) {\n    \n  }')
    editor.type('日本')
    editor.next()
    expect(editor.shown()).toBe('  for (const 日本 of [list]) {\n    \n  }')
    editor.previous()
    expect(editor.shown()).toBe('  for (const [日本] of list) {\n    \n  }')
    editor.next()
    editor.next()
    expect(editor.shown()).toBe('  for (const 日本 of list) {\n    |\n  }')
    expect(editor.next()).toBe(false)
  })

  it('writes in every place of a stop, and at every cursor', () => {
    const editor = editorWith('|\n|')
    editor.insert('${1:i}$CURSOR_INDEX = $1$2;')
    expect(editor.shown()).toBe('[i]0 = [i];\n[i]1 = [i];')
    editor.type('k')
    editor.type('👍')
    editor.next()
    editor.type('!')
    expect(editor.shown()).toBe('k👍0 = k👍!|;\nk👍1 = k👍!|;')
  })

  it('keeps stops that touch apart', () => {
    const editor = editorWith('|')
    editor.insert('$2$1$3')
    editor.type('b')
    editor.next()
    editor.type('a')
    editor.next()
    editor.type('c')
    expect(editor.shown()).toBe('abc|')
  })

  it('is one undo step, and gone after it', () => {
    const editor = editorWith('x|')
    editor.insert('($1, $2)')
    editor.undo()
    expect(editor.shown()).toBe('x|')
    expect(editor.next()).toBe(false)
  })

  it('ends with Escape, and when the cursor goes elsewhere', () => {
    const editor = editorWith('x |')
    editor.insert('${1:a} ${2:b}')
    expect(editor.leave()).toBe(true)
    expect(editor.next()).toBe(false)
    expect(editor.leave()).toBe(false)
    editor.insert('${1:a} ${2:b}')
    editor.select(0)
    expect(editor.next()).toBe(false)
  })

  it('ends when the text around it is replaced', () => {
    const editor = editorWith('x | x')
    editor.insert('${1:a} ${2:b}')
    editor.replaceAll('from disk')
    expect(editor.next()).toBe(false)
  })

  it('finishes a snippet inside another one first', () => {
    const editor = editorWith('|')
    editor.insert('log(${1:value});$0')
    editor.insert('f(${1:a}, ${2:b})')
    editor.next()
    expect(editor.shown()).toBe('log(f(a, [b]));')
    editor.next()
    expect(editor.shown()).toBe('log(f(a, b)|);')
    editor.next()
    expect(editor.shown()).toBe('log(f(a, b));|')
  })

  it('applies a transform when the stop is left', () => {
    const editor = editorWith('|')
    editor.insert('[$1, ${1/(.*)/${1:/capitalize}/}]$0')
    editor.type('name')
    editor.next()
    expect(editor.shown()).toBe('[name, Name]|')
  })
})

const own = (prefix: string, languages: Array<string> = [], name = prefix): UserSnippet => ({
  id: name,
  name,
  prefixes: [prefix],
  body: '',
  description: '',
  languages
})

describe('snippet files', () => {
  const known = new Set(['css', 'typescript'])
  it('reads what VS Code writes, comments and all, and says what it left out', () => {
    const text = `{
      // Example
      "Log": { "prefix": ["log", "cl"], "body": ["console.log($1);", "$2"], "description": "Log // it", },
      "Scoped": { "scope": "javascript, typescript", "prefix": "x", "body": "x" },
      "No words": { "body": "x" },
      "Broken": 3,
    }`
    const file = readSnippetFile(text, 'css.json', known)
    expect(file?.skipped).toEqual(['No words', 'Broken'])
    expect(file?.snippets.map(({ id: _id, ...snippet }) => snippet)).toEqual([
      {
        name: 'Log',
        prefixes: ['log', 'cl'],
        body: 'console.log($1);\n$2',
        description: 'Log // it',
        languages: ['css']
      },
      { name: 'Scoped', prefixes: ['x'], body: 'x', description: '', languages: ['javascript', 'typescript'] }
    ])
    expect(readSnippetFile(text, 'mine.code-snippets', known)?.snippets[0]?.languages).toEqual([])
    expect(readSnippetFile('not json', 'css.json', known)).toBeNull()
  })

  it('writes a file it reads again', () => {
    const snippets = [own('a', ['css'], 'Same'), { ...own('b', [], 'Same'), body: 'x\n\ty', description: 'D' }]
    const again = readSnippetFile(snippetFileText(snippets), 'all.code-snippets', known)?.snippets ?? []
    expect(again.map(({ name, prefixes, body, languages }) => [name, prefixes, body, languages])).toEqual([
      ['Same', ['a'], '', ['css']],
      ['Same 2', ['b'], 'x\n\ty', []]
    ])
  })

  it('takes a snippet it has already for the same one', () => {
    const merged = withImported([own('a'), own('b')], [{ ...own('b'), id: 'new', body: 'x' }, own('c')])
    expect(merged.map(({ id, body }) => [id, body])).toEqual([
      ['a', ''],
      ['b', 'x'],
      ['c', '']
    ])
  })
})

describe('matching', () => {
  const snippets = [own('log', ['css']), own('logger', ['css']), own('#region'), own('!!', ['css'])]
  const found = (before: string, language = 'css', isExplicit = false) =>
    matchingSnippets(snippets, language, before, isExplicit).map(({ prefix, typed }) => `${prefix} ${typed}`)
  it('goes by what stands before the cursor, whole words and signs', () => {
    expect(found('  lo')).toEqual(['log 2', 'logger 2'])
    expect(found('LOGG')).toEqual(['logger 4'])
    expect(found('catalog')).toEqual([])
    expect(found('x#re')).toEqual(['#region 3'])
    expect(found('a!!')).toEqual(['!! 2'])
    expect(found('lo', 'python')).toEqual([])
  })
  it('lists all of them only when asked for', () => {
    expect(found('')).toEqual([])
    expect(found(' ', 'css', true)).toHaveLength(4)
    expect(found('x', 'css', true)).toEqual([])
  })
})
