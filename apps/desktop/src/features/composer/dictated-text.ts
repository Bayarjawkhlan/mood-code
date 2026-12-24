import { StateEffect, StateField } from '@codemirror/state'
import type { ChangeSet, ChangeSpec, EditorState, TransactionSpec } from '@codemirror/state'
import { spaceBetween } from '@/features/voice/transcript'
import type { DictationPiece } from '@/lib/ipc'

type Span = { from: number; to: number }

type Dictated = {
  at: number
  // Only what the dictation wrote: words typed in between are not part of it.
  spans: ReadonlyArray<Span>
  // The text a later piece may still revise, until somebody edits it.
  open: Span | null
  selected: Span | null
  replaced: string
}

const setDictated = StateEffect.define<Dictated | null>()

const without = (span: Span, holes: ReadonlyArray<Span>) =>
  holes
    .reduce(
      (parts, hole) =>
        parts.flatMap((part) =>
          hole.to <= part.from || hole.from >= part.to
            ? [part]
            : [
                { from: part.from, to: hole.from },
                { from: hole.to, to: part.to }
              ]
        ),
      [span]
    )
    .filter((part) => part.from < part.to)

const written = (changes: ChangeSet) => {
  const spans: Array<Span> = []
  changes.iterChangedRanges((_fromBefore, _toBefore, from, to) => spans.push({ from, to }), true)
  return spans
}

const follow = (dictated: Dictated, changes: ChangeSet): Dictated => {
  const typed = written(changes)
  const inside = ({ from, to }: Span) => ({ from: changes.mapPos(from, 1), to: changes.mapPos(to, -1) })
  let { open, selected } = dictated
  changes.iterChangedRanges((from, to) => {
    if (open && from < open.to && to > open.from) open = null
    if (selected && from < selected.to && to > selected.from) selected = null
  }, true)
  return {
    ...dictated,
    at: changes.mapPos(dictated.at, 1),
    spans: dictated.spans.flatMap((span) => without(inside(span), typed)),
    open: open && inside(open),
    selected: selected && inside(selected)
  }
}

export const dictatedText = StateField.define<Dictated | null>({
  create: () => null,
  update: (value, transaction) => {
    for (const effect of transaction.effects) if (effect.is(setDictated)) return effect.value
    return value && transaction.docChanged ? follow(value, transaction.changes) : value
  }
})

export const beginDictation = ({ selection: { main } }: EditorState): TransactionSpec => ({
  effects: setDictated.of({
    at: main.to,
    spans: [],
    open: null,
    selected: main.empty ? null : { from: main.from, to: main.to },
    replaced: ''
  })
})

export const endDictation = (): TransactionSpec => ({ effects: setDictated.of(null) })

// Only the letters that differ are replaced, so a cursor inside the text stays where it is.
const difference = (at: number, before: string, after: string): ChangeSpec => {
  const shorter = Math.min(before.length, after.length)
  let start = 0
  while (start < shorter && before[start] === after[start]) start++
  let end = 0
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  return { from: at + start, to: at + before.length - end, insert: after.slice(start, after.length - end) }
}

const revise = (state: EditorState, dictated: Dictated, open: Span, text: string): TransactionSpec => {
  const changes = state.changes(difference(open.from, state.sliceDoc(open.from, open.to), text))
  const next = follow(dictated, changes)
  const isCursorHere = state.selection.main.empty && state.selection.main.head === open.to
  return {
    changes,
    ...(isCursorHere ? { selection: { anchor: open.from + text.length }, scrollIntoView: true } : {}),
    effects: setDictated.of({
      ...next,
      spans: [...next.spans, ...written(changes)],
      open: { from: open.from, to: open.from + text.length }
    }),
    userEvent: 'input.dictation'
  }
}

const spaced = (state: EditorState, { from, to }: Span, text: string) => {
  const before = spaceBetween(state.sliceDoc(Math.max(0, from - 2), from), text)
  const after = state.sliceDoc(to, to + 2)
  return { before, after: /^[\p{L}\p{N}]/u.test(after) ? spaceBetween(text, after) : '' }
}

// A whole dictation at once, as one that was spoken outside this message box brings it.
export const insertDictated = (state: EditorState, text: string): TransactionSpec => {
  const { from, to } = state.selection.main
  const { before, after } = spaced(state, { from, to }, text)
  return {
    changes: { from, to, insert: `${before}${text}${after}` },
    selection: { anchor: from + before.length + text.length },
    scrollIntoView: true,
    userEvent: 'input.dictation'
  }
}

export const addDictated = (state: EditorState, piece: Omit<DictationPiece, 'type'>): TransactionSpec => {
  const dictated = state.field(dictatedText)
  if (!dictated) return {}
  if (piece.revised !== null && dictated.open) return revise(state, dictated, dictated.open, piece.revised)
  if (piece.text === '') return {}
  const { from, to } = dictated.selected ?? { from: dictated.at, to: dictated.at }
  const { before, after } = spaced(state, { from, to }, piece.text)
  const start = from + before.length
  const at = start + piece.text.length
  const insert = `${before}${piece.text}${after}`
  const changes = state.changes({ from, to, insert })
  const { main } = state.selection
  const isCursorHere = main.from === from && main.to === to
  return {
    changes,
    ...(isCursorHere ? { selection: { anchor: at }, scrollIntoView: true } : {}),
    effects: setDictated.of({
      at,
      spans: [...follow(dictated, changes).spans, { from, to: from + insert.length }],
      open: piece.revised === null ? { from: start, to: at } : null,
      selected: null,
      replaced: dictated.replaced || state.sliceDoc(from, to)
    }),
    userEvent: 'input.dictation'
  }
}

export const removeDictated = (state: EditorState): TransactionSpec => {
  const dictated = state.field(dictatedText)
  if (!dictated) return {}
  const spans = dictated.spans.length > 0 ? dictated.spans : [{ from: dictated.at, to: dictated.at }]
  return {
    changes: spans.map(({ from, to }, index) => ({ from, to, insert: index === 0 ? dictated.replaced : '' })),
    effects: setDictated.of(null),
    userEvent: 'delete.dictation'
  }
}
