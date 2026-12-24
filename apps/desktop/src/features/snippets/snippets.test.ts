import '@/lib/page-stub'
import { history, redo, undo } from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'
import { EditorSelection, EditorState } from '@codemirror/state'
import type { StateCommand, TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { matchingSnippets, readSnippetFile, snippetFileText, withImported } from './library'
import { parseSnippet, variablesIn } from './parse'
import { newBudget, resolveSnippet, transformed } from './resolve'
import { insertSnippet, leaveSnippet, moveInSnippet, snippetSessions } from './session'
import type { SnippetPart, UserSnippet } from './types'

const VARIABLES: Record<string, string> = {
  TM_FILENAME: 'cart-item.test.ts',
  TM_FILENAME_BASE: 'cart-item.test',
  TM_SELECTED_TEXT: 'a()\n    b()\n  c()',
  CLIPBOARD: ''
}

const resolve = (parts: ReadonlyArray<SnippetPart>, base = '', unit = '  ') =>
  resolveSnippet(parts, { base, unit, variable: (name) => VARIABLES[name], budget: newBudget() })

// `‹1:text›` marks a stop.
const resolved = (body: string, base = '', unit = '  ') => {
  const { text, stops } = resolve(parseSnippet(body), base, unit) ?? { text: 'too much', stops: [] }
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

  it('leaves braces that are never closed as text, however many there are', () => {
    expect(resolved('${1:a ${2:b} ${3:c')).toBe('${1:a ‹2:b› ${3:c‹0:›')
    expect(resolved('${1:'.repeat(5000))).toBe(`${'${1:'.repeat(5000)}‹0:›`)
    const groups = `\${1/a/\${1:+`.repeat(5000)
    expect(parseSnippet(`${groups}}`).length).toBeGreaterThan(0)
  })

  it.each([
    ['^(a+)+$', 'a'.repeat(60)],
    ['(.*)(.*)(.*)(.*)(.*)(.*)(.*)x', 'a'.repeat(60)],
    ['.*.*.*.*.*x', 'a'.repeat(80)]
  ])('gives up on the pattern %s', (pattern, text) =>
    expect(transformed(`${text}!`, { pattern, flags: '', format: [] }, newBudget())).toBe(`${text}!`)
  )

  it('refuses what would be too much text, and keeps the end of what is not', () => {
    const doubling = Array.from({ length: 40 }, (_, index) => `\${${index + 1}:$${index + 2}$${index + 2}x}`).join('')
    expect(resolved(doubling)).toBe('too much')
    const around = (selection: string) =>
      resolveSnippet(parseSnippet('{\n\t$TM_SELECTED_TEXT\n}'), {
        base: '',
        unit: '  ',
        variable: () => selection,
        budget: newBudget()
      })?.text
    expect(around('a\n'.repeat(150_000))).toMatch(/^\{\n {2}a\n {2}a\n[^]*\n\}$/)
    expect(around('a'.repeat(1_100_000))).toBeUndefined()
  })

  it('writes the whole text when it has too many stops for them all', () => {
    const items = Array.from({ length: 3000 }, (_, index) => `<a href="$${index + 1}"></a>`).join('')
    const { text = '', stops = [] } = resolve(parseSnippet(items)) ?? {}
    expect(text).toBe('<a href=""></a>'.repeat(3000))
    expect(stops.at(-1)).toMatchObject({ number: 0, from: text.length })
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
    change: (from: number, to: number, insert: string, userEvent?: string) =>
      view.dispatch({ changes: { from, to, insert }, userEvent }),
    select: (at: number) => view.dispatch({ selection: { anchor: at } }),
    undo: () => run(undo),
    redo: () => run(redo),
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

  it.each([
    ['from the start of a stop', 2, 12],
    ['around a stop', 0, 14],
    ['right after a stop', 8, 9]
  ])('ends when text from elsewhere comes %s', (_, from, to) => {
    const editor = editorWith('x | x')
    editor.insert('${1:public} ${2:name}')
    editor.change(from, to, 'async load() {}')
    expect(editor.next()).toBe(false)
  })

  it('goes on after a change elsewhere, and after an undo and redo in a stop', () => {
    const editor = editorWith('x\n|')
    editor.insert('${1:a} ${2:b}')
    editor.change(0, 1, 'import x')
    editor.type('c')
    editor.undo()
    editor.redo()
    editor.next()
    expect(editor.shown()).toBe('import x\nc [b]')
  })

  it('ends when more than a stop is pasted over', () => {
    const editor = editorWith('|')
    editor.insert('${1:a} ${2:b}')
    editor.change(0, 3, 'pasted', 'input.paste')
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
    const { snippets: merged, left } = withImported(
      [own('a'), own('b')],
      [{ ...own('b'), id: 'new', body: 'x' }, own('c')]
    )
    expect(left).toEqual([])
    expect(merged.map(({ id, body }) => [id, body])).toEqual([
      ['a', ''],
      ['b', 'x'],
      ['c', '']
    ])
  })

  it('says which ones are too long or too many', () => {
    const file = { long: { prefix: 'l', body: 'x'.repeat(50_001) }, ok: { prefix: 'o', body: 'x'.repeat(50_000) } }
    expect(readSnippetFile(JSON.stringify(file), 'a.code-snippets', known)).toMatchObject({
      snippets: [{ name: 'ok' }],
      skipped: [],
      tooLong: ['long']
    })
    const many = Array.from({ length: 2001 }, (_, index) => own(`s${index}`))
    const { snippets, left } = withImported([own('a')], many)
    expect(snippets).toHaveLength(2000)
    expect(left.map(({ name }) => name)).toEqual(['s1999', 's2000'])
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
