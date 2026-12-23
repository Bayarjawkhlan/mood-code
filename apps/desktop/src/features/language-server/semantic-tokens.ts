import type { Text } from '@codemirror/state'
import type { LspSemanticLegend } from './types'

export type TokenColor = 'type' | 'function' | 'constant' | 'support' | 'variable'

export type ColoredToken = { from: number; to: number; color: TokenColor }

// Comments, strings, numbers and keywords are left to the grammar, which knows them at once.
const COLORS: Record<string, TokenColor> = {
  namespace: 'type',
  type: 'type',
  class: 'type',
  enum: 'type',
  interface: 'type',
  struct: 'type',
  typeParameter: 'type',
  typeAlias: 'type',
  union: 'type',
  trait: 'type',
  builtinType: 'type',
  parameter: 'variable',
  variable: 'variable',
  property: 'variable',
  event: 'variable',
  enumMember: 'constant',
  const: 'constant',
  static: 'constant',
  function: 'function',
  method: 'function',
  // TypeScript's word for a method.
  member: 'function',
  macro: 'function',
  decorator: 'function'
}

const FROM_LIBRARY = new Set<TokenColor>(['variable', 'function'])

const FIELDS = 5

// Five numbers a token: line and column counted from the token before, length, type and a bit for each modifier.
export const coloredTokens = (
  doc: Text,
  data: ReadonlyArray<number>,
  { tokenTypes, tokenModifiers }: LspSemanticLegend,
  within: { from: number; to: number }
) => {
  const library = tokenModifiers.indexOf('defaultLibrary')
  const lastLine = doc.lineAt(within.to).number
  const tokens: Array<ColoredToken> = []
  let line = 1
  let column = 0
  for (let at = 0; at + FIELDS <= data.length; at += FIELDS) {
    const down = data[at] ?? 0
    const right = data[at + 1] ?? 0
    const length = data[at + 2] ?? 0
    const type = data[at + 3] ?? 0
    const modifiers = data[at + 4] ?? 0
    line += down
    column = down > 0 ? right : column + right
    if (line > lastLine || line > doc.lines) break
    const color = COLORS[tokenTypes[type] ?? '']
    if (!color) continue
    const { from: start, to: end } = doc.line(line)
    const from = start + column
    const to = Math.min(from + length, end)
    if (from >= to || to < within.from) continue
    const isLibrary = library !== -1 && (modifiers & (1 << library)) !== 0
    tokens.push({ from, to, color: isLibrary && FROM_LIBRARY.has(color) ? 'support' : color })
  }
  return tokens
}
