import { syntaxTree } from '@codemirror/language'
import { EditorState, StateField } from '@codemirror/state'
import type { ChangeSpec, Extension, Transaction } from '@codemirror/state'
import { useSettings } from '@/features/settings/store'

type Span = { from: number; to: number }

// The tag name the cursor is in and the same name at the other end of the element.
type Link = { own: Span; other: Span }

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode']

const OPEN = new Set(['OpenTag', 'JSXOpenTag'])
const CLOSE = new Set(['CloseTag', 'JSXCloseTag'])
const NAMES = ['TagName', 'JSXBuiltin', 'JSXIdentifier', 'JSXMemberExpression', 'JSXNamespacedName']
const NAME_TEXT = /^[\p{L}\p{N}_.:$-]*$/u
const MAX_DEPTH = 5

const nameOf = (tag: SyntaxNode | null) => {
  for (let child = tag?.firstChild; child; child = child.nextSibling) {
    if (NAMES.includes(child.name)) return { from: child.from, to: child.to }
    if (child.name.endsWith('Attribute')) return null
  }
  return null
}

const linkAround = (state: EditorState, pos: number, side: 1 | -1): Link | null => {
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side)
  for (let depth = 0; node && depth < MAX_DEPTH && !OPEN.has(node.name) && !CLOSE.has(node.name); depth++)
    node = node.parent
  if (!node?.parent) return null
  const partner = OPEN.has(node.name) ? node.parent.lastChild : node.parent.firstChild
  if (!partner || !(OPEN.has(node.name) ? CLOSE : OPEN).has(partner.name)) return null
  const own = nameOf(node)
  const other = nameOf(partner)
  return own && other && own.from <= pos && pos <= own.to ? { own, other } : null
}

const hasSameName = ({ doc }: EditorState, { own, other }: Link) => {
  const name = doc.sliceString(own.from, own.to)
  return name === doc.sliceString(other.from, other.to) && NAME_TEXT.test(name)
}

const linksIn = (state: EditorState, known: ReadonlyArray<Link>) => {
  const links: Array<Link> = []
  for (const { from, to } of state.selection.ranges) {
    const link =
      known.find(({ own }) => own.from <= from && to <= own.to) ??
      linkAround(state, from, -1) ??
      linkAround(state, from, 1)
    if (link && to <= link.own.to && hasSameName(state, link)) links.push(link)
  }
  return links
}

const mapped = (span: Span, { changes }: Transaction) => ({
  from: changes.mapPos(span.from, -1),
  to: changes.mapPos(span.to, 1)
})

const links = StateField.define<ReadonlyArray<Link>>({
  create: () => [],
  update: (before, transaction) => {
    if (!transaction.docChanged && !transaction.selection) return before
    // Kept while the name is typed, as a tag without a name, or half of one, is no pair to the grammar.
    const known = transaction.docChanged
      ? before.map(({ own, other }) => ({ own: mapped(own, transaction), other: mapped(other, transaction) }))
      : before
    return linksIn(transaction.state, known)
  }
})

const touches = (span: Span, from: number, to: number) => from <= span.to && to >= span.from

const mirrored = ({ own, other }: Link, transaction: Transaction) => {
  const copies: Array<ChangeSpec> = []
  let isPlain = true
  transaction.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    if (touches(other, from, to)) isPlain = false
    if (!touches(own, from, to)) return
    const insert = inserted.toString()
    if (from < own.from || to > own.to || !NAME_TEXT.test(insert)) isPlain = false
    else copies.push({ from: other.from + from - own.from, to: other.from + to - own.from, insert })
  })
  return isPlain ? copies : []
}

const isTyped = (transaction: Transaction) =>
  (transaction.isUserEvent('input') || transaction.isUserEvent('delete')) &&
  !transaction.isUserEvent('input.type.compose')

export const linkedTags: Extension = [
  links,
  EditorState.transactionFilter.of((transaction) => {
    if (!transaction.docChanged || !isTyped(transaction) || !useSettings.getState().editorLinkedTags) return transaction
    const changes = transaction.startState.field(links).flatMap((link) => mirrored(link, transaction))
    return changes.length > 0 ? [transaction, { changes }] : transaction
  })
]
