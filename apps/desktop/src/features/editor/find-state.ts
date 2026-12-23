import { Annotation, StateEffect, StateField } from '@codemirror/state'
import type { ChangeDesc, EditorState, Transaction } from '@codemirror/state'
import type { FindQuery, SearchProblem } from '@/lib/ipc'
import { mappedMarks } from './find-marks'
import type { Marks } from './find-marks'

type Range = { from: number; to: number }

export type FindAsk = Omit<FindQuery, 'replacement'> & { replacement: string }

export type FindState = {
  isOpen: boolean
  isReplacing: boolean
  ask: FindAsk
  // `searching` while `marks` are not yet those of the current text and question.
  status: 'searching' | 'ready' | 'slow'
  problem: SearchProblem | null
  marks: Marks
  hasMore: boolean
  // The part of the text to stay in; null is all of it.
  scope: ReadonlyArray<Range> | null
  // Where the user last put the cursor, and what was selected then. Moves made by the find bar do not count.
  start: number
  selected: ReadonlyArray<Range>
  replaced: number | null
  // Grows with every ⌘F, so the bar takes the focus again.
  focusRequest: number
}

type Found = Partial<Pick<FindState, 'status' | 'problem' | 'marks' | 'hasMore' | 'replaced'>>

export const setFind = StateEffect.define<Partial<FindState>>()

export const setFound = StateEffect.define<Found>()

// A selection the find bar made.
export const byFind = Annotation.define<boolean>()

const NOTHING: FindAsk = {
  pattern: '',
  matchCase: false,
  wholeWord: false,
  isRegex: false,
  preserveCase: false,
  replacement: ''
}

// The next file starts with the question of the last one.
let lastAsk = NOTHING

export const lastFindAsk = () => lastAsk

const mappedRanges = (ranges: ReadonlyArray<Range>, changes: ChangeDesc) =>
  ranges.map(({ from, to }) => {
    const start = changes.mapPos(from, -1)
    return { from: start, to: Math.max(start, changes.mapPos(to, 1)) }
  })

const isWaiting = (state: FindState) => state.isOpen && state.ask.pattern !== ''

const asksAnew = (before: FindState, after: FindState) =>
  after.isOpen !== before.isOpen ||
  after.ask !== before.ask ||
  after.scope !== before.scope ||
  after.isReplacing !== before.isReplacing

const withChanges = (state: FindState, { changes }: Transaction): FindState => ({
  ...state,
  marks: mappedMarks(state.marks, changes),
  status: isWaiting(state) ? 'searching' : state.status,
  scope: state.scope && mappedRanges(state.scope, changes),
  start: changes.mapPos(state.start),
  selected: mappedRanges(state.selected, changes),
  replaced: null
})

const withSelection = (state: FindState, { state: { selection } }: Transaction): FindState => ({
  ...state,
  start: selection.main.from,
  selected: selection.ranges.filter((range) => !range.empty).map(({ from, to }) => ({ from, to }))
})

const withPatch = (state: FindState, patch: Partial<FindState>): FindState => {
  const next = { ...state, ...patch }
  if (patch.ask) lastAsk = patch.ask
  if (!asksAnew(state, next)) return next
  return isWaiting(next)
    ? { ...next, status: 'searching', replaced: null }
    : { ...next, status: 'ready', problem: null, marks: [], hasMore: false, replaced: null }
}

export const findField = StateField.define<FindState>({
  create: ({ selection }) => ({
    isOpen: false,
    isReplacing: false,
    ask: NOTHING,
    status: 'ready',
    problem: null,
    marks: [],
    hasMore: false,
    scope: null,
    start: selection.main.from,
    selected: selection.ranges.filter((range) => !range.empty).map(({ from, to }) => ({ from, to })),
    replaced: null,
    focusRequest: 0
  }),
  update(value, transaction) {
    let next = transaction.docChanged ? withChanges(value, transaction) : value
    if (transaction.selection && !transaction.annotation(byFind)) next = withSelection(next, transaction)
    for (const effect of transaction.effects) {
      if (effect.is(setFind)) next = withPatch(next, effect.value)
      else if (effect.is(setFound)) next = { ...next, ...effect.value }
    }
    return next
  }
})

export const findStateOf = (state: EditorState) => state.field(findField)

export const queryOf = ({ ask, isReplacing }: FindState): FindQuery => ({
  ...ask,
  replacement: isReplacing ? ask.replacement : null
})
