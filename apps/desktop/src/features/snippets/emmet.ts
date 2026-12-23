import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { Prec } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import { ViewPlugin, keymap } from '@codemirror/view'
import type { EditorView } from '@codemirror/view'
import type * as EmmetModule from 'emmet'
import { languageNameOf } from '@/features/editor/extensions'
import { useEditor } from '@/features/editor/store'
import { useSettings } from '@/features/settings/store'
import { emmetPlace } from './emmet-context'
import type { EmmetPlace, EmmetSyntax } from './emmet-context'
import { insertSnippet } from './session'
import type { SnippetPart } from './types'

type Emmet = typeof EmmetModule

let emmet: Emmet | null = null
let loading: Promise<Emmet | null> | null = null

const loadEmmet = () => {
  loading ??= import('emmet').then(
    (module) => (emmet = module),
    (error: unknown) => {
      console.error('Could not load Emmet', error)
      loading = null
      return null
    }
  )
  return loading
}

const LANGUAGES = new Set([
  'HTML',
  'Vue',
  'Angular Template',
  'PHP',
  'Liquid',
  'Jinja',
  'CSS',
  'SCSS',
  'LESS',
  'TSX',
  'JSX'
])

const isEmmetFile = (path: string) =>
  useSettings.getState().editorEmmet && LANGUAGES.has(languageNameOf(path, useEditor.getState().languages[path]) ?? '')

const HTML_TAGS = new Set(
  'a abbr address article aside audio b blockquote body br button canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p picture pre progress q s samp script search section select slot small source span strong style sub summary sup svg table tbody td template textarea tfoot th thead time title tr track u ul var video wbr'.split(
    ' '
  )
)

// `df` and `posa` are short forms Emmet guesses at; a longer word is a property being typed.
const MAX_SHORT = 4

const MAX_REPEAT = 500
const MAX_LINE = 2000
const MAX_BLANK = 500

// Around a field in what Emmet gives back; no text a user types holds them.
const FIELD = /\uE000([^\uE000\uE001]*)\uE001/

const field = (_index: number, placeholder: string) => `\uE000${placeholder}\uE001`

const expand = (abbreviation: string, syntax: EmmetSyntax) => {
  if (!emmet) return null
  try {
    return emmet.default(abbreviation, {
      type: syntax === 'css' ? 'stylesheet' : 'markup',
      syntax,
      maxRepeat: MAX_REPEAT,
      options: {
        'output.field': field,
        'output.indent': '\t',
        ...(syntax === 'jsx' && { 'output.selfClosingStyle': 'xhtml' as const })
      }
    })
  } catch {
    return null
  }
}

const partsOf = (expanded: string): Array<SnippetPart> =>
  expanded.split(FIELD).flatMap((text, index): Array<SnippetPart> => {
    if (index % 2 === 0) return text ? [{ kind: 'text', text }] : []
    const parts = text ? [{ kind: 'text' as const, text }] : null
    return [{ kind: 'stop', number: (index + 1) / 2, parts, choices: null, transform: null }]
  })

let cssNames: ReadonlySet<string> | null = null

const knownCss = () => {
  if (!cssNames) {
    const snippets = emmet?.resolveConfig({ type: 'stylesheet', syntax: 'css' }).snippets ?? {}
    const properties = Object.values(snippets).flatMap((value) => /^[a-z-]+(?=:|$)/.exec(value)?.[0] ?? [])
    cssNames = new Set([...Object.keys(snippets), ...properties])
  }
  return cssNames
}

const isTag = (word: string) => HTML_TAGS.has(word)

// Emmet makes something of any word, `foo` becomes `<foo></foo>` or `font: optional`, so a word has to be one it knows.
const isMeant = (abbreviation: string, expanded: string, { syntax }: EmmetPlace, before: string) => {
  if (syntax === 'css') {
    const [, word = ''] = /^([a-z@-]+?)(?=-?\d|[:!+#]|$)/i.exec(abbreviation) ?? []
    const known = knownCss()
    const isShort = word.length <= MAX_SHORT && ![...known].some((name) => name.startsWith(word))
    if (word === abbreviation && !known.has(word) && !isShort) return false
    return expanded.split('\n').every((line) => {
      const property = /^[a-z-]+(?=:)/.exec(line)?.[0]
      return property === undefined || known.has(property)
    })
  }
  // After words it is far more often more of them: `node.js`, `v1.2`, `p>0.05`.
  if (!/(?:^|[>(])\s*$/.test(before)) return false
  if (abbreviation === '!') return syntax === 'html'
  if (isTag(abbreviation)) return true
  if (!/[.#>*+:[{^()]/.test(abbreviation) || /[.#>*+:^]$/.test(abbreviation)) return false
  const [root = ''] = /^[\w-]*/.exec(abbreviation) ?? []
  if (root === '') return /^[.#[({]/.test(abbreviation)
  // In HTML one capital letter is more often a name (`Mr.Smith`) than a component.
  const component = syntax === 'jsx' ? /^[A-Z]/ : /^[A-Z][a-z\d]+[A-Z]/
  return isTag(root) || root.includes('-') || component.test(root)
}

type Found = { from: number; to: number; abbreviation: string; expanded: string; place: EmmetPlace }

// Enter takes the first of an open list, so only what can hardly be a sentence is offered.
const isOffered = (state: EditorState, { from, abbreviation, place }: Found) => {
  if (place.syntax === 'css') return true
  const before = state.sliceDoc(Math.max(from - MAX_BLANK, 0), from).trimEnd()
  if (!/(?:^|[>})%])$/.test(before)) return false
  return /^[.#!]/.test(abbreviation) || isTag(/^\w*/.exec(abbreviation)?.[0] ?? '')
}

const abbreviationAt = (state: EditorState, pos: number, canBeCode: boolean): Found | null => {
  const line = state.doc.lineAt(pos)
  if (!emmet || line.length > MAX_LINE) return null
  for (const type of ['markup', 'stylesheet'] as const) {
    const found = emmet.extract(line.text, pos - line.from, { type, lookAhead: true })
    if (!found?.abbreviation) continue
    const from = line.from + found.start
    const place = emmetPlace(state, from)
    if (!place || (place.syntax === 'css') !== (type === 'stylesheet') || (!place.isSure && !canBeCode)) continue
    const expanded = expand(found.abbreviation, place.syntax)
    const isWanted = expanded && isMeant(found.abbreviation, expanded, place, line.text.slice(0, found.start))
    if (isWanted) return { from, to: line.from + found.end, abbreviation: found.abbreviation, expanded, place }
  }
  return null
}

const apply = (view: EditorView, found: ReadonlyArray<Found>) =>
  insertSnippet(view, {
    snippet: found.map(({ expanded }) => partsOf(expanded)),
    targets: found.map(({ from, to }) => ({ from, to })),
    variable: () => ''
  })

const foundAtCursors = (state: EditorState) => {
  const found = state.selection.ranges.map((range) => (range.empty ? abbreviationAt(state, range.head, true) : null))
  const all = found.filter((item) => item !== null)
  const isApart = all.every((item, index) => index === 0 || item.from >= (all[index - 1]?.to ?? 0))
  return all.length === found.length && isApart ? all : null
}

const expandAbbreviation = (view: EditorView) => {
  if (view.state.readOnly || view.composing) return false
  const found = foundAtCursors(view.state)
  return found !== null && apply(view, found)
}

const preview = (expanded: string) => () => {
  const dom = document.createElement('pre')
  dom.className = 'cm-snippet-preview'
  dom.textContent = expanded
    .replaceAll('\t', '  ')
    .replace(/\uE000([^\uE001]*)\uE001/g, (_, text: string) => text || '…')
  return dom
}

export const emmetCompletions =
  (path: string) =>
  async (context: CompletionContext): Promise<CompletionResult | null> => {
    if (!isEmmetFile(path)) return null
    await loadEmmet()
    if (context.aborted) return null
    const { state, pos } = context
    const found = abbreviationAt(state, pos, false)
    if (!found || !isOffered(state, found)) return null
    const option: Completion = {
      label: found.abbreviation,
      detail: 'Emmet',
      type: 'snippet',
      info: preview(found.expanded),
      apply: (view, _completion, from, to) => {
        const all = view.state.selection.ranges.length > 1 ? foundAtCursors(view.state) : null
        apply(view, all ?? [{ ...found, from, to }])
      }
    }
    return { from: found.from, to: found.to, filter: false, options: [option] }
  }

export const emmetKeys = (path: string) => [
  // Tab cannot wait for it, so it is here before the first key.
  ViewPlugin.define(() => {
    if (isEmmetFile(path)) void loadEmmet()
    return {}
  }),
  Prec.high(keymap.of([{ key: 'Tab', run: (view) => isEmmetFile(path) && expandAbbreviation(view) }]))
]
