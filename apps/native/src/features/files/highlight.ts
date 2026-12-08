import type { Parser } from '@lezer/common'
import { parser as css } from '@lezer/css'
import { highlightCode, tags as t, tagHighlighter } from '@lezer/highlight'
import { parser as html } from '@lezer/html'
import { parser as javascript } from '@lezer/javascript'
import { parser as json } from '@lezer/json'
import { GFM, parser as markdown } from '@lezer/markdown'
import { parser as python } from '@lezer/python'
import { parser as rust } from '@lezer/rust'
import { parser as yaml } from '@lezer/yaml'

import type { Palette } from '@/theme/palette'

type TokenClass = keyof Omit<Palette['syntax'], 'text' | 'lineNumber'>

type Token = { text: string; kind: TokenClass | null }

export type Line = Token[]

// Highlighting a whole 1 MiB file on the JS thread stalls the viewer; the rest renders as plain text.
const MAX_HIGHLIGHT_CHARS = 160_000

const highlighter = tagHighlighter([
  {
    tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword, t.self],
    class: 'keyword'
  },
  { tag: [t.string, t.special(t.string), t.regexp, t.escape, t.character, t.attributeValue], class: 'string' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: 'comment' },
  { tag: [t.number, t.integer, t.float, t.bool, t.atom, t.null, t.unit], class: 'number' },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName), t.tagName], class: 'type' },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.function(t.definition(t.variableName)),
      t.macroName
    ],
    class: 'function'
  },
  { tag: [t.propertyName, t.attributeName, t.labelName, t.definition(t.propertyName)], class: 'variable' },
  { tag: t.heading, class: 'heading' },
  { tag: [t.link, t.url, t.monospace], class: 'link' },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator, t.quote], class: 'punctuation' }
])

const markdownParser = markdown.configure([GFM])

const BY_EXTENSION: Record<string, Parser> = {
  ts: javascript.configure({ dialect: 'ts' }),
  mts: javascript.configure({ dialect: 'ts' }),
  cts: javascript.configure({ dialect: 'ts' }),
  tsx: javascript.configure({ dialect: 'ts jsx' }),
  js: javascript,
  mjs: javascript,
  cjs: javascript,
  jsx: javascript.configure({ dialect: 'jsx' }),
  json: json,
  jsonc: json,
  css: css,
  html: html,
  htm: html,
  md: markdownParser,
  markdown: markdownParser,
  mdx: markdownParser,
  rs: rust,
  py: python,
  yml: yaml,
  yaml: yaml
}

const ALIASES: Record<string, string> = {
  typescript: 'ts',
  javascript: 'js',
  rust: 'rs',
  python: 'py',
  shell: '',
  bash: '',
  sh: ''
}

export function parserFor(nameOrLanguage: string): Parser | null {
  const lower = nameOrLanguage.toLowerCase()
  const key = ALIASES[lower] ?? (lower.includes('.') ? (lower.split('.').pop() ?? '') : lower)
  return BY_EXTENSION[key] ?? null
}

function plainLines(code: string): Line[] {
  return code.split('\n').map((text) => (text ? [{ text, kind: null }] : []))
}

export function highlightLines(code: string, parser: Parser | null): Line[] {
  if (!parser) return plainLines(code)
  const head = code.length > MAX_HIGHLIGHT_CHARS ? code.slice(0, code.lastIndexOf('\n', MAX_HIGHLIGHT_CHARS) + 1) : code
  const lines: Line[] = [[]]
  try {
    highlightCode(
      head,
      parser.parse(head),
      highlighter,
      (text, classes) => {
        // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- an empty class list is no kind
        lines[lines.length - 1]?.push({ text, kind: (classes.split(' ')[0] as TokenClass | undefined) || null })
      },
      () => lines.push([])
    )
  } catch {
    return plainLines(code)
  }
  if (head.length < code.length) {
    lines.pop()
    lines.push(...plainLines(code.slice(head.length)))
  }
  return lines
}
