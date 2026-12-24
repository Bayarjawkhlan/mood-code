import { language, syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'

export type EmmetSyntax = 'html' | 'jsx' | 'css'

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode']

// `isSure` is false where the text could be code as well, so only Tab expands there and nothing is offered.
export type EmmetPlace = { syntax: EmmetSyntax; isSure: boolean }

const MARKUP_LANGUAGES = new Set(['html', 'vue', 'angular', 'php', 'liquid', 'jinja'])

const LITERAL = /comment|string|literal|regexp|url/i

const TAG_PARTS = /^(?:JSX)?(?:OpenTag|CloseTag|SelfClosingTag|FragmentTag|Attribute.*|Escape)$/

const TESTED = /^(?:If|While|Do|Switch|With|For)Statement$/

const CSS: EmmetPlace = { syntax: 'css', isSure: true }

const isPropertyStart = ({ doc }: EditorState, pos: number) => {
  const line = doc.lineAt(pos)
  return /(?:^|[{};]|\*\/)\s*$/.test(line.text.slice(0, pos - line.from))
}

export const emmetPlace = (state: EditorState, pos: number): EmmetPlace | null => {
  const inner = syntaxTree(state).resolveInner(pos, 1)
  if (LITERAL.test(inner.name)) return null
  const isMarkup = MARKUP_LANGUAGES.has(state.facet(language)?.name ?? '')
  let hasBlock = false
  for (let node: SyntaxNode | null = inner; node; node = node.parent) {
    const { name, from, parent } = node
    if (TAG_PARTS.test(name)) return null
    switch (name) {
      case 'JSXElement':
        return { syntax: 'jsx', isSure: true }
      case 'ParenthesizedExpression':
        return !TESTED.test(parent?.name ?? '') && state.sliceDoc(from + 1, pos).trim() === ''
          ? { syntax: 'jsx', isSure: false }
          : null
      case 'Block':
        hasBlock ||= state.sliceDoc(from, from + 1) === '{'
        break
      case 'StyleSheet':
      case 'Styles':
        return hasBlock && isPropertyStart(state, pos) ? CSS : null
      case 'Script':
        return null
      case 'Document':
        return isMarkup ? { syntax: 'html', isSure: true } : null
      case 'Template':
        return isMarkup && inner.name === 'Text' ? { syntax: 'html', isSure: true } : null
    }
  }
  return null
}
