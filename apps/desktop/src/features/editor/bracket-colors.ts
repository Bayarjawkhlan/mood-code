import { LRLanguage, language, syntaxTree } from '@codemirror/language'
import { RangeSetBuilder } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { useSettings } from '@/features/settings/store'
import { hasNewSetting } from './live-setting'

// A template's `${` and Ruby's `#{` are one token.
const OPENING = /^[$#]?[([{]$/
const CLOSING = /^[)\]}]$/
const BRACKETS = /[()[\]{}]/g
const SKIPPED = /comment|string|regexp|character/i

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode']

const MAX_CHILDREN = 8
const MAX_LINES_BACK = 1000

export type Bracket = { from: number; to: number; depth: number }

// An opening bracket comes early in what it opens, so a list of thousands of items costs no more than a short one.
const isOpenAt = (node: SyntaxNode, pos: number) => {
  let depth = 0
  let count = 0
  for (let child = node.firstChild; child && child.to <= pos && count < MAX_CHILDREN; child = child.nextSibling) {
    if (OPENING.test(child.name)) depth++
    else if (CLOSING.test(child.name)) depth--
    count++
  }
  return depth > 0
}

const treeBrackets = (state: EditorState, from: number, to: number) => {
  const tree = syntaxTree(state)
  let depth = 0
  for (let node: SyntaxNode | null = tree.resolveInner(from, -1); node; node = node.parent)
    if (node.from < from && node.to > from && isOpenAt(node, from)) depth++
  const brackets: Array<Bracket> = []
  tree.iterate({
    from,
    to,
    enter: (node) => {
      if (node.from < from || node.to > to) return
      if (OPENING.test(node.name)) brackets.push({ from: node.from, to: node.to, depth: depth++ })
      else if (CLOSING.test(node.name)) {
        depth = Math.max(depth - 1, 0)
        brackets.push({ from: node.from, to: node.to, depth })
      }
    }
  })
  return brackets
}

// Languages without a grammar know no pairs: counted from the last line above that starts at the edge.
const textBrackets = (state: EditorState, from: number, to: number) => {
  const { doc } = state
  const tree = syntaxTree(state)
  let line = doc.lineAt(from)
  for (let count = 0; line.number > 1 && count < MAX_LINES_BACK && !/^[^\s)\]}]/.test(line.text); count++)
    line = doc.line(line.number - 1)
  const brackets: Array<Bracket> = []
  let depth = 0
  for (const match of doc.sliceString(line.from, to).matchAll(BRACKETS)) {
    const at = line.from + match.index
    if (SKIPPED.test(tree.resolveInner(at, 1).name)) continue
    const isOpening = OPENING.test(match[0])
    if (!isOpening) depth = Math.max(depth - 1, 0)
    if (at >= from) brackets.push({ from: at, to: at + 1, depth })
    if (isOpening) depth++
  }
  return brackets
}

export const bracketsIn = (state: EditorState, from: number, to: number): Array<Bracket> => {
  const grammar = state.facet(language)
  if (!grammar) return []
  return grammar instanceof LRLanguage ? treeBrackets(state, from, to) : textBrackets(state, from, to)
}

const COLORS = ['--code-number', '--code-keyword', '--code-function']

const marks = COLORS.map((_, index) => Decoration.mark({ class: `cm-bracket-${index}` }))

const colorsIn = (view: EditorView): DecorationSet => {
  if (!useSettings.getState().editorBracketColors) return Decoration.none
  const builder = new RangeSetBuilder<Decoration>()
  for (const { from, to } of view.visibleRanges) {
    for (const bracket of bracketsIn(view.state, from, to)) {
      const mark = marks[bracket.depth % marks.length]
      if (mark) builder.add(bracket.from, bracket.to, mark)
    }
  }
  return builder.finish()
}

export const bracketColors = [
  ViewPlugin.define(
    (view) => ({
      decorations: colorsIn(view),
      update(update: ViewUpdate) {
        const isParsed = syntaxTree(update.startState) !== syntaxTree(update.state)
        if (update.docChanged || update.viewportChanged || isParsed || hasNewSetting(update))
          this.decorations = colorsIn(update.view)
      }
    }),
    { decorations: (plugin) => plugin.decorations }
  ),
  EditorView.baseTheme(
    Object.fromEntries(
      COLORS.map((color, index) => [`.cm-bracket-${index}, .cm-bracket-${index} span`, { color: `var(${color})` }])
    )
  )
]
