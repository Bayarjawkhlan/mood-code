import { ChangeSet, Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { LANGUAGE_PLUGINS } from './constants'
import {
  configurationSection,
  copyText,
  definitionTargets,
  diagnosticsAt,
  languageIdOf,
  mapDiagnostics,
  markRange,
  nextDiagnostic,
  pathFromUri,
  splitHover,
  stringContentRange,
  toEditorDiagnostics,
  toOffset,
  toPosition,
  uriFromPath,
  urlRangeAt,
  worstSeverity
} from './protocol'
import type { EditorDiagnostic } from './types'

const doc = Text.of(["import { useAppForm } from './form'", '', 'form.setErro(1)', 'const 😀 = 1'])

const range = (startLine: number, startChar: number, endLine: number, endChar: number) => ({
  start: { line: startLine, character: startChar },
  end: { line: endLine, character: endChar }
})

const diagnostic = (from: number, to: number, overrides: Partial<EditorDiagnostic> = {}): EditorDiagnostic => ({
  from,
  to,
  severity: 'error',
  message: 'm',
  code: null,
  unnecessary: false,
  deprecated: false,
  sent: { range: range(0, 0, 0, 0), message: 'm' },
  ...overrides
})

describe('positions', () => {
  it('round-trips offsets and LSP positions in UTF-16 units', () => {
    const offset = doc.line(4).from + 'const 😀'.length
    expect(toPosition(doc, offset)).toEqual({ line: 3, character: 8 })
    expect(toOffset(doc, { line: 3, character: 8 })).toBe(offset)
    for (const pos of [0, 5, doc.line(2).from, doc.line(3).to, doc.length]) {
      expect(toOffset(doc, toPosition(doc, pos))).toBe(pos)
    }
  })

  it('clamps positions past a line or the document', () => {
    expect(toOffset(doc, { line: 2, character: 999 })).toBe(doc.line(3).to)
    expect(toOffset(doc, { line: 99, character: 0 })).toBe(doc.length)
    expect(toOffset(doc, { line: -1, character: -4 })).toBe(0)
  })
})

describe('uris', () => {
  it('encodes each path segment and decodes it back', () => {
    const path = '/Users/me/my app/#1/node_modules/@types/node/index.d.ts'
    const uri = uriFromPath(path)
    expect(uri).toBe('file:///Users/me/my%20app/%231/node_modules/%40types/node/index.d.ts')
    expect(pathFromUri(uri)).toBe(path)
    expect(pathFromUri('file:///a/%40types/x.ts')).toBe('/a/@types/x.ts')
    expect(pathFromUri('untitled:1')).toBeNull()
  })

  it('knows the language of each file type with a language server', () => {
    expect(languageIdOf('/a/b.ts')).toBe('typescript')
    expect(languageIdOf('/a/b.MTS')).toBe('typescript')
    expect(languageIdOf('/a/b.tsx')).toBe('typescriptreact')
    expect(languageIdOf('/a/b.cjs')).toBe('javascript')
    expect(languageIdOf('/a/b.jsx')).toBe('javascriptreact')
    expect(languageIdOf('/a/b.py')).toBe('python')
    expect(languageIdOf('/a/b.HPP')).toBe('cpp')
    expect(languageIdOf('/a/b.txt')).toBeNull()
    expect(languageIdOf('/a/.ts')).toBeNull()
    expect(languageIdOf('/a/index.HTM')).toBe('html')
    expect(languageIdOf('/a/theme.scss')).toBe('scss')
    expect(languageIdOf('/a/ci.yml')).toBe('yaml')
    expect(languageIdOf('/a/package.json')).toBe('json')
  })

  it('knows the wave-two languages, including Dockerfiles named without an extension', () => {
    const cases = {
      '/a/lib/main.dart': 'dart',
      '/a/init.lua': 'lua',
      '/a/lib/app.ex': 'elixir',
      '/a/mix.exs': 'elixir',
      '/a/build.zig': 'zig',
      '/a/Main.scala': 'scala',
      '/a/build.sbt': 'scala',
      '/a/Main.hs': 'haskell',
      '/a/schema.sql': 'sql',
      '/a/Cargo.toml': 'toml',
      '/a/README.md': 'markdown',
      '/a/notes.markdown': 'markdown',
      '/a/main.tf': 'terraform',
      '/a/prod.tfvars': 'terraform-vars',
      '/a/Dockerfile': 'dockerfile',
      '/a/Containerfile': 'dockerfile',
      '/a/api.Dockerfile': 'dockerfile'
    }
    for (const [path, id] of Object.entries(cases)) {
      expect(languageIdOf(path)).toBe(id)
      expect(LANGUAGE_PLUGINS[id]).toBeDefined()
    }
    expect(languageIdOf('/a/dockerfile')).toBeNull()
    expect(languageIdOf('/a/constructor')).toBeNull()
  })

  it('treats config files that allow comments as JSON with comments', () => {
    expect(languageIdOf('/a/tsconfig.json')).toBe('jsonc')
    expect(languageIdOf('/a/tsconfig.build.json')).toBe('jsonc')
    expect(languageIdOf('/a/.babelrc')).toBe('jsonc')
    expect(languageIdOf('/a/.vscode/settings.json')).toBe('jsonc')
    expect(languageIdOf('/a/settings.json')).toBe('json')
    expect(languageIdOf('/a/b.jsonc')).toBe('jsonc')
  })
})

describe('diagnostics', () => {
  it('maps LSP diagnostics to offsets, labels and tags, sorted by position', () => {
    const items = toEditorDiagnostics(doc, [
      { range: range(3, 6, 3, 8), severity: 2, message: 'unused', tags: [1] },
      {
        range: range(2, 5, 2, 12),
        severity: 1,
        code: 2551,
        source: 'typescript',
        message: "Property 'setErro' does not exist. Did you mean 'setError'?"
      },
      { range: range(0, 0, 0, 6), severity: 4, code: 'x1', source: 'eslint', message: 'hint', tags: [2] },
      { range: range(1, 0, 1, 2), severity: 3, source: 'golangci-lint', message: 'from a linter' }
    ])
    expect(items.map((item) => [item.from, item.severity, item.code])).toEqual([
      [0, 'hint', 'eslint x1'],
      [doc.line(2).from, 'info', 'golangci-lint'],
      [doc.line(3).from + 5, 'error', 'ts 2551'],
      [doc.line(4).from + 6, 'warning', null]
    ])
    expect(items[2]?.to).toBe(doc.line(3).from + 12)
    expect(items[3]?.unnecessary).toBe(true)
    expect(items[0]?.deprecated).toBe(true)
    expect(toEditorDiagnostics(doc, [{ range: range(0, 0, 0, 1), message: 'x' }])[0]?.severity).toBe('error')
  })

  it('follows edits before, inside and around a diagnostic', () => {
    const items = [diagnostic(10, 15)]
    const insertBefore = ChangeSet.of({ from: 2, insert: 'abc' }, 40)
    expect(mapDiagnostics(items, insertBefore)[0]).toMatchObject({ from: 13, to: 18 })
    const typeAtEnd = ChangeSet.of({ from: 15, insert: 'r' }, 40)
    expect(mapDiagnostics(items, typeAtEnd)[0]).toMatchObject({ from: 10, to: 15 })
    const typeAtStart = ChangeSet.of({ from: 10, insert: 'r' }, 40)
    expect(mapDiagnostics(items, typeAtStart)[0]).toMatchObject({ from: 11, to: 16 })
    const deleteAll = ChangeSet.of({ from: 8, to: 20 }, 40)
    expect(mapDiagnostics(items, deleteAll)[0]).toMatchObject({ from: 8, to: 8 })
  })

  it('finds diagnostics under a position and the next and previous problem with wrap-around', () => {
    const items = [diagnostic(30, 34), diagnostic(5, 9), diagnostic(8, 12)]
    expect(diagnosticsAt(items, 9).map((item) => item.from)).toEqual([5, 8])
    expect(diagnosticsAt(items, 20)).toEqual([])
    expect(nextDiagnostic(items, 5, 1)?.from).toBe(8)
    expect(nextDiagnostic(items, 30, 1)?.from).toBe(5)
    expect(nextDiagnostic(items, 8, -1)?.from).toBe(5)
    expect(nextDiagnostic(items, 5, -1)?.from).toBe(30)
    expect(nextDiagnostic([], 5, 1)).toBeNull()
  })

  it('widens an empty range to a neighbouring character', () => {
    expect(markRange(doc, 3, 7)).toEqual({ from: 3, to: 7 })
    expect(markRange(doc, 3, 3)).toEqual({ from: 3, to: 4 })
    const end = doc.line(1).to
    expect(markRange(doc, end, end)).toEqual({ from: end - 1, to: end })
    const empty = doc.line(2).from
    expect(markRange(doc, empty, empty)).toBeNull()
  })

  it('picks the worst severity and formats the copied text', () => {
    expect(worstSeverity(['hint', 'warning', 'info'])).toBe('warning')
    expect(worstSeverity(['warning', 'error'])).toBe('error')
    expect(worstSeverity([])).toBeNull()
    expect(copyText({ message: 'Bad', code: 'ts 2551' })).toBe('Bad (ts 2551)')
    expect(copyText({ message: 'Bad', code: null })).toBe('Bad')
  })
})

describe('hover', () => {
  it('splits the signature fence from the documentation', () => {
    const hover = splitHover({
      contents: {
        kind: 'markdown',
        value: '\n```typescript\n(property) phoneNumber?: string | undefined\n```\nThe phone number.\n\n*@see* `x`'
      }
    })
    expect(hover.signature).toEqual({ code: '(property) phoneNumber?: string | undefined', language: 'typescript' })
    expect(hover.docs).toBe('The phone number.\n\n*@see* `x`')
  })

  it('keeps a multi-line signature and handles hovers without one', () => {
    expect(splitHover({ contents: { kind: 'markdown', value: '```ts\n(alias) a\nimport a\n```' } }).signature).toEqual({
      code: '(alias) a\nimport a',
      language: 'ts'
    })
    expect(splitHover({ contents: { kind: 'markdown', value: 'Just *docs*' } })).toEqual({
      signature: null,
      docs: 'Just *docs*'
    })
    expect(splitHover({ contents: [{ language: 'typescript', value: 'let x: number' }, 'More'] })).toEqual({
      signature: { code: 'let x: number', language: 'typescript' },
      docs: 'More'
    })
    expect(splitHover({ contents: { kind: 'plaintext', value: 'a_b' } }).docs).toBe('a\\_b')
  })
})

describe('definitions', () => {
  it('reads locations and location links, dropping duplicates and non-file targets', () => {
    const r = range(6, 13, 6, 23)
    expect(definitionTargets({ uri: 'file:///p/src/form.ts', range: r })).toEqual([
      { path: '/p/src/form.ts', range: r }
    ])
    expect(
      definitionTargets([
        { uri: 'file:///p/a.ts', range: r },
        { uri: 'file:///p/a.ts', range: r },
        { targetUri: 'file:///p/%40types/b.d.ts', targetRange: range(0, 0, 9, 0), targetSelectionRange: r },
        { uri: 'untitled:x', range: r }
      ])
    ).toEqual([
      { path: '/p/a.ts', range: r },
      { path: '/p/@types/b.d.ts', range: r }
    ])
    expect(definitionTargets(null)).toEqual([])
  })
})

describe('link ranges', () => {
  it('finds the whole URL under the pointer, without trailing punctuation', () => {
    const text = '// see https://example.com/a/b?q=1. and more'
    expect(urlRangeAt(text, 10)).toEqual({ from: 7, to: 34, url: 'https://example.com/a/b?q=1' })
    expect(urlRangeAt(text, 33)).toEqual({ from: 7, to: 34, url: 'https://example.com/a/b?q=1' })
    expect(urlRangeAt(text, 34)).toBeNull()
    expect(urlRangeAt(text, 2)).toBeNull()
    expect(urlRangeAt("fetch('http://localhost:3000/api')", 12)).toEqual({
      from: 7,
      to: 32,
      url: 'http://localhost:3000/api'
    })
  })

  it('covers a string literal between its quotes', () => {
    expect(stringContentRange("'@/core/core.module'", 20)).toEqual({ from: 21, to: 39 })
    expect(stringContentRange('"./a.json"', 0)).toEqual({ from: 1, to: 9 })
    expect(stringContentRange('`x`', 5)).toEqual({ from: 6, to: 7 })
    expect(stringContentRange('core.module', 4)).toEqual({ from: 4, to: 15 })
    expect(stringContentRange("''", 0)).toBeNull()
    expect(stringContentRange('`a\nb`', 0)).toBeNull()
  })
})

describe('configurationSection', () => {
  const settings = { yaml: { schemaStore: { enable: false } }, http: { proxy: '' } }

  it('answers a dotted section, the whole settings without one, and null for an unknown one', () => {
    expect(configurationSection(settings, { section: 'yaml' })).toEqual({ schemaStore: { enable: false } })
    expect(configurationSection(settings, { section: 'yaml.schemaStore.enable' })).toBe(false)
    expect(configurationSection(settings, { scopeUri: 'file:///a' })).toBe(settings)
    expect(configurationSection(settings, { section: '[yaml]' })).toBeNull()
    expect(configurationSection(settings, { section: 'http.proxy.host' })).toBeNull()
  })
})
