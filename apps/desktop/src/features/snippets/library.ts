import { isRecord, parseList, stringOr } from '@/lib/parse'
import { parseJsonc } from '@/lib/theme-map'
import type { UserSnippet } from './types'

export const MAX_BODY = 50_000
export const MAX_SNIPPETS = 2000

// CodeMirror's names of languages whose id in VS Code is not the name in small letters.
const LANGUAGE_IDS: Record<string, string> = {
  'C++': 'cpp',
  'C#': 'csharp',
  'F#': 'fsharp',
  'Common Lisp': 'lisp',
  'Objective-C++': 'objective-cpp',
  'Properties files': 'properties',
  JSX: 'javascriptreact',
  LaTeX: 'latex',
  'MS SQL': 'sql',
  MySQL: 'sql',
  PLSQL: 'sql',
  PostgreSQL: 'sql',
  SQLite: 'sql',
  'MariaDB SQL': 'sql',
  Shell: 'shellscript',
  Stylus: 'stylus',
  TSX: 'typescriptreact',
  'VB.NET': 'vb',
  'Angular Template': 'html'
}

export const languageId = (name: string | null) =>
  name === null ? 'plaintext' : (LANGUAGE_IDS[name] ?? name.toLowerCase())

const textsIn = (raw: unknown) =>
  (Array.isArray(raw) ? raw : [raw]).filter((item): item is string => typeof item === 'string')

const listIn = (text: string) =>
  text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)

const parseUserSnippet = (raw: unknown): UserSnippet | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.body !== 'string') return null
  const prefixes = textsIn(raw.prefixes).filter((prefix) => prefix.trim() !== '')
  if (prefixes.length === 0 || raw.body.length > MAX_BODY) return null
  return {
    id: raw.id,
    name: stringOr(raw.name, prefixes[0] ?? ''),
    prefixes,
    body: raw.body,
    description: stringOr(raw.description, ''),
    languages: textsIn(raw.languages)
  }
}

export const parseUserSnippets = (raw: unknown) => parseList(raw, parseUserSnippet).slice(0, MAX_SNIPPETS)

export type SnippetFile = { snippets: Array<UserSnippet>; skipped: Array<string>; tooLong: Array<string> }

// Null when it is no snippet file. `css.json` names its language; a `.code-snippets` file has a scope for each.
export const readSnippetFile = (text: string, fileName: string, known: ReadonlySet<string>): SnippetFile | null => {
  let file: unknown
  try {
    file = parseJsonc(text)
  } catch {
    return null
  }
  if (!isRecord(file)) return null
  const stem = fileName.replace(/\.[^.]*$/, '')
  const own = fileName.endsWith('.json') && known.has(stem) ? [stem] : []
  const skipped: Array<string> = []
  const tooLong: Array<string> = []
  const snippets = Object.entries(file).flatMap(([name, raw]) => {
    if (!isRecord(raw)) {
      skipped.push(name)
      return []
    }
    const scope = typeof raw.scope === 'string' ? listIn(raw.scope) : []
    const body = Array.isArray(raw.body) || typeof raw.body === 'string' ? textsIn(raw.body).join('\n') : null
    if (body !== null && body.length > MAX_BODY) {
      tooLong.push(name)
      return []
    }
    const snippet = parseUserSnippet({
      id: crypto.randomUUID(),
      name,
      prefixes: textsIn(raw.prefix),
      body,
      description: textsIn(raw.description).join('\n'),
      languages: scope.length > 0 ? scope : own
    })
    if (snippet) return [snippet]
    skipped.push(name)
    return []
  })
  return { snippets, skipped, tooLong }
}

const single = (texts: ReadonlyArray<string>) => (texts.length === 1 ? texts[0] : texts)

export const snippetFileText = (snippets: ReadonlyArray<UserSnippet>) => {
  const file = new Map<string, unknown>()
  for (const { name, prefixes, body, description, languages } of snippets) {
    let key = name
    for (let count = 2; file.has(key); count++) key = `${name} ${count}`
    file.set(key, {
      ...(languages.length > 0 && { scope: languages.join(',') }),
      prefix: single(prefixes),
      body: single(body.split('\n')),
      ...(description && { description })
    })
  }
  return `${JSON.stringify(Object.fromEntries(file), null, 2)}\n`
}

// Another one with the same name and words is the same snippet, brought in again.
export const withImported = (own: ReadonlyArray<UserSnippet>, imported: ReadonlyArray<UserSnippet>) => {
  const keyOf = ({ name, prefixes, languages }: UserSnippet) => JSON.stringify([name, prefixes, languages])
  const ids = new Map(own.map((snippet) => [keyOf(snippet), snippet.id]))
  const updated = new Map(own.map((snippet) => [snippet.id, snippet]))
  for (const snippet of imported) {
    const id = ids.get(keyOf(snippet)) ?? snippet.id
    updated.set(id, { ...snippet, id })
  }
  const all = [...updated.values()]
  return { snippets: all.slice(0, MAX_SNIPPETS), left: all.slice(MAX_SNIPPETS) }
}

const WORD = /[\p{L}\p{N}_$]/u

const typedPart = (prefix: string, before: string) => {
  for (let length = Math.min(prefix.length, before.length); length > 0; length--) {
    const start = before.length - length
    if (before.slice(start).toLowerCase() !== prefix.slice(0, length).toLowerCase()) continue
    const isInWord = WORD.test(prefix[0] ?? '') && start > 0 && WORD.test(before[start - 1] ?? '')
    if (!isInWord) return length
  }
  return 0
}

export type SnippetMatch = { snippet: UserSnippet; prefix: string; typed: number }

export const matchingSnippets = (
  snippets: ReadonlyArray<UserSnippet>,
  language: string,
  before: string,
  isExplicit: boolean
): Array<SnippetMatch> => {
  const matches = snippets
    .filter(({ languages }) => languages.length === 0 || languages.includes(language))
    .flatMap((snippet) => snippet.prefixes.map((prefix) => ({ snippet, prefix, typed: typedPart(prefix, before) })))
  // Asked for in the middle of a word that starts none of them, the list is about that word.
  const canListAll = isExplicit && !WORD.test(before.at(-1) ?? '')
  return matches
    .filter(({ typed }) => typed > 0 || canListAll)
    .toSorted((a, b) => b.typed - a.typed || a.prefix.length - b.prefix.length || (a.prefix < b.prefix ? -1 : 1))
}
