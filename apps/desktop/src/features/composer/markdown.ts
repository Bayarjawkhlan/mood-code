import { indentLess, indentMore, insertNewline, insertNewlineAndIndent } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { LanguageDescription, ensureSyntaxTree, getIndentUnit, indentString, syntaxTree } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { EditorSelection } from '@codemirror/state'
import type { ChangeSpec, EditorState, StateCommand, TransactionSpec } from '@codemirror/state'

// Names and aliases first, then file extensions (`py`, `rs`), then a looser match on the name.
export const findLanguage = (info: string) => {
  if (!info) return null
  const lower = info.toLowerCase()
  return (
    LanguageDescription.matchLanguageName(languages, info, false) ??
    languages.find((description) => description.extensions.some((extension) => extension.toLowerCase() === lower)) ??
    LanguageDescription.matchLanguageName(languages, info, true)
  )
}

const roundTrips = (description: LanguageDescription, token: string) =>
  !/\s/.test(token) && findLanguage(token) === description

// The shortest familiar name a fence can carry: `ts` or `rb` when an alias is also the file extension.
const languageToken = (description: LanguageDescription) => {
  const [extension] = description.extensions
  const candidates = [
    ...description.alias.filter((alias) => alias === extension),
    description.name.toLowerCase(),
    ...description.alias
  ]
  return candidates.find((token) => roundTrips(description, token)) ?? null
}

export const pickableLanguages = languages
  .flatMap((description) => {
    const token = languageToken(description)
    return token ? [{ description, token }] : []
  })
  .sort((a, b) => a.description.name.localeCompare(b.description.name, 'en', { sensitivity: 'base' }))

// Pasting a URL over a selection would otherwise rewrite the text into a link, and the prompt is sent as typed.
export const markdownSupport = markdown({
  base: markdownLanguage,
  codeLanguages: findLanguage,
  addKeymap: false,
  completeHTMLTags: false,
  pasteURLAsLink: false
})

const PARSE_BUDGET_MS = 50

const treeOf = (state: EditorState) => ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET_MS) ?? syntaxTree(state)

export type CodeBlock = {
  from: number
  infoFrom: number
  openTo: number
  lang: string
  codeFrom: number
  codeTo: number
  closeFrom: number
  to: number
}

// Only closed, top-level fences with at least one line between them become a block; the rest stays text.
export const codeBlocks = (state: EditorState): Array<CodeBlock> => {
  const { doc } = state
  const blocks: Array<CodeBlock> = []
  for (let node = treeOf(state).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== 'FencedCode') continue
    const open = node.firstChild
    const close = node.lastChild
    if (open?.name !== 'CodeMark' || close?.name !== 'CodeMark' || close.from === open.from) continue
    const openLine = doc.lineAt(node.from)
    const closeLine = doc.lineAt(close.from)
    if (closeLine.number < openLine.number + 2) continue
    const info = node.getChild('CodeInfo')
    blocks.push({
      from: openLine.from,
      infoFrom: open.to,
      openTo: openLine.to,
      lang: info ? (doc.sliceString(info.from, info.to).split(/\s/)[0] ?? '') : '',
      codeFrom: openLine.to + 1,
      codeTo: closeLine.from - 1,
      closeFrom: closeLine.from,
      to: closeLine.to
    })
  }
  return blocks
}

const blockAround = (blocks: ReadonlyArray<CodeBlock>, pos: number) =>
  blocks.find((block) => pos >= block.codeFrom && pos <= block.codeTo)

export type InlineStyle = 'code' | 'strong' | 'em'

type Span = { from: number; to: number }

export type InlineSpan = Span & { style: InlineStyle; marks: Array<Span> }

const INLINE_STYLES: Record<string, { style: InlineStyle; mark: string }> = {
  InlineCode: { style: 'code', mark: 'CodeMark' },
  StrongEmphasis: { style: 'strong', mark: 'EmphasisMark' },
  Emphasis: { style: 'em', mark: 'EmphasisMark' }
}

type ListMark = Span & { kind: 'bullet' | 'ordered' }

export const inlineMarkdown = (state: EditorState) => {
  const spans: Array<InlineSpan> = []
  const lists: Array<ListMark> = []
  treeOf(state).iterate({
    enter: (node) => {
      if (node.name === 'FencedCode' || node.name === 'CodeBlock') return false
      if (node.name === 'ListMark') {
        lists.push({
          from: node.from,
          to: node.to,
          kind: node.node.parent?.parent?.name === 'OrderedList' ? 'ordered' : 'bullet'
        })
        return false
      }
      const inline = INLINE_STYLES[node.name]
      if (!inline) return undefined
      const marks = node.node.getChildren(inline.mark).map(({ from, to }) => ({ from, to }))
      spans.push({ from: node.from, to: node.to, style: inline.style, marks })
      return undefined
    }
  })
  return { spans, lists }
}

const touchesSelection = (state: EditorState, from: number, to: number) =>
  !state.readOnly && state.selection.ranges.some((range) => range.from <= to && range.to >= from)

type HiddenFence = { block: CodeBlock; side: 'open' | 'close' }

// Fence lines hide unless the selection is on that line; inline markers unless it is inside their span. A read-only
// view (a sent prompt) never reveals them.
export const hiddenMarkers = (
  state: EditorState,
  blocks: ReadonlyArray<CodeBlock>,
  spans: ReadonlyArray<InlineSpan>
) => {
  const fences: Array<HiddenFence> = []
  for (const block of blocks) {
    if (!touchesSelection(state, block.from, block.openTo)) fences.push({ block, side: 'open' })
    if (!touchesSelection(state, block.closeFrom, block.to)) fences.push({ block, side: 'close' })
  }
  const marks = spans
    .filter((span) => !touchesSelection(state, span.from, span.to))
    .flatMap((span) => span.marks)
    .sort((a, b) => a.from - b.from)
  return { fences, marks }
}

const isBlank = (text: string) => text.trim() === ''

const LIST_ITEM = /^(\s*)(?:([-*+])|(\d{1,9})([.)]))(\s+)/

export type ListItem = { indent: string; next: string; contentStart: number; isEmpty: boolean }

export const listItem = (text: string): ListItem | null => {
  const match = LIST_ITEM.exec(text)
  if (!match) return null
  const [whole, indent = '', bullet, number, delimiter = '.', space = ' '] = match
  const next = bullet ?? `${Number(number) + 1}${delimiter}`
  return { indent, next: `${next}${space}`, contentStart: whole.length, isEmpty: isBlank(text.slice(whole.length)) }
}

const isCodeLine = (state: EditorState, pos: number) => {
  const start = treeOf(state).resolve(pos, 1)
  for (let node: typeof start | null = start; node; node = node.parent) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock') return true
  }
  return false
}

const OPEN_FENCE = /^ {0,3}(`{3,})([^\s`]*)[ \t]*$/

const isClosed = (node: { firstChild: { from: number } | null; lastChild: { name: string; from: number } | null }) =>
  node.lastChild?.name === 'CodeMark' && node.lastChild.from !== node.firstChild?.from

// A ``` line opens a block only when nothing closes it yet and it does not close a block above it.
const fenceToOpen = (state: EditorState, lineFrom: number, lineTo: number, text: string) => {
  const match = OPEN_FENCE.exec(text)
  if (!match) return null
  for (let node = treeOf(state).topNode.firstChild; node; node = node.nextSibling) {
    if (node.from > lineTo) break
    if (node.name !== 'FencedCode' || node.to < lineFrom) continue
    if (node.from < lineFrom || isClosed(node)) return null
  }
  return match[1] ?? '```'
}

const leaveBlock = (state: EditorState, block: CodeBlock, remove: ChangeSpec | null, opensLine: boolean) => {
  const { doc } = state
  const next = block.to < doc.length ? doc.lineAt(block.to + 1) : null
  const addsLine = !next || (opensLine && next.length > 0)
  const changes = state.changes([...(remove ? [remove] : []), ...(addsLine ? [{ from: block.to, insert: '\n' }] : [])])
  const after = changes.mapPos(block.to, 1)
  return {
    changes,
    selection: EditorSelection.cursor(addsLine ? after : after + 1),
    scrollIntoView: true,
    userEvent: 'input'
  } satisfies TransactionSpec
}

// In a block, the second empty line at its end leaves it; one blank line inside code stays.
const newlineInBlock = (state: EditorState, block: CodeBlock): TransactionSpec | null => {
  const { head } = state.selection.main
  const line = state.doc.lineAt(head)
  if (line.to !== block.codeTo || !isBlank(line.text) || line.from <= block.codeFrom) return null
  const previous = state.doc.line(line.number - 1)
  if (!isBlank(previous.text)) return null
  const from = previous.from > block.codeFrom ? previous.from - 1 : previous.to
  return leaveBlock(state, block, { from, to: line.to }, true)
}

const newlineInList = (state: EditorState): TransactionSpec | null => {
  const { head } = state.selection.main
  const line = state.doc.lineAt(head)
  const item = listItem(line.text)
  if (!item || head - line.from < item.contentStart || isCodeLine(state, line.from)) return null
  if (item.isEmpty) {
    return {
      changes: { from: line.from, to: line.to },
      selection: { anchor: line.from },
      scrollIntoView: true,
      userEvent: 'delete'
    }
  }
  return { ...state.replaceSelection(`\n${item.indent}${item.next}`), scrollIntoView: true, userEvent: 'input' }
}

const openBlock = (state: EditorState): TransactionSpec | null => {
  const { head } = state.selection.main
  const line = state.doc.lineAt(head)
  if (head !== line.to) return null
  const fence = fenceToOpen(state, line.from, line.to, line.text)
  if (!fence) return null
  return {
    changes: { from: line.to, insert: `\n\n${fence}` },
    selection: { anchor: line.to + 1 },
    scrollIntoView: true,
    userEvent: 'input'
  }
}

// Shift+Enter: ``` opens a block, a list item continues or ends its list, a block's trailing blank lines leave it.
export const markdownNewline: StateCommand = (target) => {
  const { state, dispatch } = target
  if (!state.selection.main.empty) return insertNewline(target)
  const block = blockAround(codeBlocks(state), state.selection.main.head)
  if (block) {
    const leave = newlineInBlock(state, block)
    if (!leave) return insertNewlineAndIndent(target)
    dispatch(state.update(leave))
    return true
  }
  const spec = openBlock(state) ?? newlineInList(state)
  if (!spec) return insertNewline(target)
  dispatch(state.update(spec))
  return true
}

export const leaveBlockBelow: StateCommand = ({ state, dispatch }) => {
  const { main } = state.selection
  if (!main.empty) return false
  const block = blockAround(codeBlocks(state), main.head)
  if (!block || state.doc.lineAt(main.head).to !== block.codeTo) return false
  dispatch(state.update(leaveBlock(state, block, null, false)))
  return true
}

// The fences hide, so Backspace never joins code with one: an empty block goes whole, otherwise the cursor stops.
export const backspaceAtBlock: StateCommand = ({ state, dispatch }) => {
  const { main } = state.selection
  if (!main.empty) return false
  for (const block of codeBlocks(state)) {
    if (main.head === block.codeFrom) {
      if (block.codeFrom === block.codeTo) {
        dispatch(
          state.update({
            changes: { from: block.from, to: block.to },
            selection: { anchor: block.from },
            scrollIntoView: true,
            userEvent: 'delete.backward'
          })
        )
      }
      return true
    }
    if (block.to < state.doc.length && main.head === block.to + 1) {
      const isEmptyLine = state.doc.lineAt(main.head).length === 0
      dispatch(
        state.update({
          changes: isEmptyLine ? { from: block.to, to: main.head } : [],
          selection: { anchor: block.codeTo },
          scrollIntoView: true,
          userEvent: 'delete.backward'
        })
      )
      return true
    }
  }
  return false
}

export const deleteForwardAtBlock: StateCommand = ({ state }) => {
  const { main } = state.selection
  return main.empty && codeBlocks(state).some((block) => main.head === block.codeTo || main.head === block.from - 1)
}

// Backspace right after a list marker removes the marker, so the item turns back into a plain line.
export const deleteListMarker: StateCommand = ({ state, dispatch }) => {
  const { main } = state.selection
  if (!main.empty) return false
  const line = state.doc.lineAt(main.head)
  const item = listItem(line.text)
  if (!item || main.head - line.from !== item.contentStart || isCodeLine(state, line.from)) return false
  const from = line.from + item.indent.length
  dispatch(
    state.update({
      changes: { from, to: main.head },
      selection: { anchor: from },
      scrollIntoView: true,
      userEvent: 'delete.backward'
    })
  )
  return true
}

export const fenceLanguageChange = (state: EditorState, from: number, token: string): ChangeSpec | null => {
  const block = codeBlocks(state).find((candidate) => candidate.from === from)
  if (!block || block.lang === token) return null
  return { from: block.infoFrom, to: block.openTo, insert: token }
}

const selectionInBlock = (state: EditorState) => {
  const blocks = codeBlocks(state)
  return state.selection.ranges.some((range) => blockAround(blocks, range.head) !== undefined)
}

export const indentInBlock: StateCommand = (target) => {
  const { state, dispatch } = target
  if (!selectionInBlock(state)) return false
  if (!state.selection.main.empty) return indentMore(target)
  dispatch(
    state.update(state.replaceSelection(indentString(state, getIndentUnit(state))), {
      scrollIntoView: true,
      userEvent: 'input.indent'
    })
  )
  return true
}

export const dedentInBlock: StateCommand = (target) => selectionInBlock(target.state) && indentLess(target)
