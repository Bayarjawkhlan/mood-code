import { indentService, indentUnit } from '@codemirror/language'
import { EditorSelection, EditorState, StateEffect, StateField, Transaction } from '@codemirror/state'
import type { Extension, Range } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { indentText } from '@/features/editor/indentation'
import { useStatus } from '@/features/editor/status'
import { edited, excerptAt, filePlace, linesOf, piecesOf } from './excerpts'
import type { Edited, Piece } from './excerpts'
import { BelowWidget, TopWidget } from './headings'
import type { Syntax } from './syntax'
import type { Excerpts, FileNote, Lock } from './types'

type Shown = {
  excerpts: Excerpts
  locks: ReadonlyMap<string, Lock>
  notes: Readonly<Record<string, FileNote>>
  widgets: DecorationSet
}

export const setExcerpts = StateEffect.define<Excerpts>()
export const setLocks = StateEffect.define<ReadonlyMap<string, Lock>>()
export const setNotes = StateEffect.define<Readonly<Record<string, FileNote>>>()

const editedIn = new WeakMap<Transaction, Edited>()

export const editOf = (transaction: Transaction) => {
  if (!transaction.docChanged || transaction.effects.some((effect) => effect.is(setExcerpts))) return null
  const known = editedIn.get(transaction)
  if (known) return known
  const edit = edited(shownIn(transaction.startState).excerpts, transaction.changes)
  editedIn.set(transaction, edit)
  return edit
}

const NOTHING: FileNote = { isDirty: false, disk: null }

const widgetsOf = ({ excerpts, locks, notes }: Omit<Shown, 'widgets'>): DecorationSet => {
  const { list } = excerpts
  const widgets: Array<Range<Decoration>> = []
  let lastShown = 0
  list.forEach((excerpt, index) => {
    const { path, at, end } = excerpt
    const isFirst = list[index - 1]?.path !== path
    const { first, last, total } = linesOf(excerpts, excerpt)
    const top = new TopWidget({
      path,
      isFirst,
      hidden: first - 1 - (isFirst ? 0 : lastShown),
      lock: locks.get(path) ?? null,
      ...(notes[path] ?? NOTHING)
    })
    widgets.push(Decoration.widget({ widget: top, block: true, side: -1 }).range(at))
    if (list[index + 1]?.path !== path && last < total)
      widgets.push(Decoration.widget({ widget: new BelowWidget(path, total - last), block: true, side: 1 }).range(end))
    lastShown = last
  })
  return Decoration.set(widgets)
}

const shownField = StateField.define<Shown>({
  create: () => ({ excerpts: { docs: new Map(), list: [] }, locks: new Map(), notes: {}, widgets: Decoration.none }),
  update: (value, transaction) => {
    let { excerpts, locks, notes } = value
    excerpts = editOf(transaction)?.excerpts ?? excerpts
    for (const effect of transaction.effects) {
      if (effect.is(setExcerpts)) excerpts = effect.value
      if (effect.is(setLocks)) locks = effect.value
      if (effect.is(setNotes)) notes = effect.value
    }
    if (excerpts === value.excerpts && locks === value.locks && notes === value.notes) return value
    return { excerpts, locks, notes, widgets: widgetsOf({ excerpts, locks, notes }) }
  },
  provide: (field) => EditorView.decorations.from(field, (shown) => shown.widgets)
})

export const shownIn = (state: EditorState) => state.field(shownField)

// A selection over a heading that is deleted or typed over is cut to the excerpts. Anything else that would carry text
// from one file into the next, such as moving a line down, is refused.
const CUT_EVENT = /^(?:input|input\.(?:type|paste|drop)(?:\..+)?|delete\..+)$/

const REPLACE_EVENT = /^input\.replace/

const keepInside = EditorState.transactionFilter.of((transaction) => {
  if (!transaction.docChanged) return transaction
  const { excerpts, locks } = shownIn(transaction.startState)
  const { list } = excerpts
  const canEdit = (path: string) => !locks.has(path)
  const wanted: Array<Piece> = []
  transaction.changes.iterChanges((from, to, _fromB, _toB, insert) => wanted.push({ from, to, insert }))
  const isInside = ({ from, to }: Piece) => to <= (excerptAt(list, from)?.end ?? 0)
  const isFree = ({ from }: Piece) => canEdit(excerptAt(list, from)?.path ?? '')
  if (wanted.every((change) => isInside(change) && isFree(change))) return transaction
  if (wanted.some((change) => !isFree(change)))
    queueMicrotask(() => toast.info(t`This file is open for reading only.`, { id: 'excerpts-read-only' }))

  const event = transaction.annotation(Transaction.userEvent) ?? ''
  const isCut = CUT_EVENT.test(event)
  if (!isCut && !REPLACE_EVENT.test(event)) return []
  const parts = wanted
    .filter((change) => isCut || (isInside(change) && isFree(change)))
    .map((change) => piecesOf(list, change, canEdit))
    .filter((pieces) => pieces.length > 0)
  const changes = transaction.startState.changes(parts.flat())
  if (changes.empty) return []
  if (!isCut) {
    const selection = transaction.startState.selection.map(changes)
    return { changes, selection, userEvent: event, effects: transaction.effects }
  }
  const cursors = parts.flatMap(([first]) =>
    first ? EditorSelection.cursor(changes.mapPos(first.from, -1) + first.insert.length) : []
  )
  return { changes, selection: EditorSelection.create(cursors), userEvent: event, scrollIntoView: true }
})

const isOverBorder = ({ state }: EditorView) => {
  const { list } = shownIn(state).excerpts
  return state.selection.ranges.some(({ from, to }) => excerptAt(list, from) !== excerptAt(list, to))
}

const typeOver = (view: EditorView, text: string) =>
  view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.type', scrollIntoView: true })

// Typing over headings lets the browser take them out of the page, and the text CodeMirror then reads there is wrong.
const typeOverBorders = EditorView.domEventHandlers({
  beforeinput: (event, view) => {
    const { data, inputType, isComposing } = event
    if (data === null || isComposing || !inputType.startsWith('insert') || !isOverBorder(view)) return false
    event.preventDefault()
    typeOver(view, data)
    return true
  },
  compositionstart: (_event, view) => {
    if (isOverBorder(view)) typeOver(view, '')
    return false
  }
})

const cursorPath = (state: EditorState) =>
  excerptAt(shownIn(state).excerpts.list, state.selection.main.head)?.path ?? null

const cursorIndent = (state: EditorState) => useStatus.getState().indents[cursorPath(state) ?? '']

const inFile = (state: EditorState, pos: number) => {
  const { excerpts } = shownIn(state)
  const excerpt = excerptAt(excerpts.list, pos)
  return excerpt ? { path: excerpt.path, pos: excerpt.from + Math.min(pos, excerpt.end) - excerpt.at } : null
}

const languageOf = (syntax: Syntax): Extension => [
  EditorState.languageData.of((state, pos, side) => {
    const place = inFile(state, pos)
    return place ? syntax.dataAt(place.path, place.pos, side) : []
  }),
  indentService.of((context, pos) => {
    const place = inFile(context.state, pos)
    const broken = context.simulatedBreak === null ? null : inFile(context.state, context.simulatedBreak)
    return place ? syntax.indentationAt(place.path, place.pos, broken?.pos ?? null) : null
  }),
  indentUnit.compute([shownField, 'selection'], (state) => {
    const indent = cursorIndent(state)
    return indent ? indentText(indent.indent.size, indent.indent) : '  '
  }),
  EditorState.tabSize.compute([shownField, 'selection'], (state) => cursorIndent(state)?.tabWidth ?? 2)
]

export const initial = (excerpts: Excerpts, locks: ReadonlyMap<string, Lock>) =>
  shownField.init(() => ({ excerpts, locks, notes: {}, widgets: widgetsOf({ excerpts, locks, notes: {} }) }))

export const excerptsState = (syntax: Syntax): Extension => [keepInside, typeOverBorders, languageOf(syntax)]

export const placeAt = (state: EditorState, pos: number) => filePlace(shownIn(state).excerpts, pos)

const placeMark = Decoration.mark({ class: 'cm-excerpt-place' })

export const marksOf = (ranges: ReadonlyArray<{ from: number; to: number }>) =>
  StateField.define<DecorationSet>({
    create: () =>
      Decoration.set(
        ranges.filter(({ from, to }) => from < to).map(({ from, to }) => placeMark.range(from, to)),
        true
      ),
    update: (value, transaction) => (transaction.docChanged ? value.map(transaction.changes) : value),
    provide: (field) => EditorView.decorations.from(field)
  })
