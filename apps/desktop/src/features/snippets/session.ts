import { startCompletion } from '@codemirror/autocomplete'
import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { indentUnit } from '@codemirror/language'
import { EditorSelection, Prec, RangeSet, StateEffect, StateField } from '@codemirror/state'
import type {
  ChangeDesc,
  EditorState,
  Extension,
  Range,
  SelectionRange,
  Transaction,
  TransactionSpec
} from '@codemirror/state'
import { Decoration, EditorView, WidgetType, keymap } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { parseSnippet } from './parse'
import { newBudget, resolveSnippet, transformed } from './resolve'
import type { ResolvedStop, SnippetPart } from './types'

type Place = ResolvedStop & { copy: number }

// The numbers in the order Tab goes through them, 0 last.
type Session = { places: ReadonlyArray<Place>; numbers: ReadonlyArray<number>; active: number }

const activeNumber = ({ numbers, active }: Session) => numbers[active] ?? 0

const activePlaces = (session: Session) => session.places.filter(({ number }) => number === activeNumber(session))

// Text typed at the edge of the stop in use belongs to it and to what it lies in, and to no neighbour.
const mapSession = (session: Session, changes: ChangeDesc): Session => {
  const active = activePlaces(session)
  const places = session.places.map((place) => {
    const own = active.filter(({ copy }) => copy === place.copy)
    const isActive = place.number === activeNumber(session)
    const inside = own.filter(({ within }) => within.includes(place.order))
    if (isActive || (place.from === place.to && inside.length > 0))
      return { ...place, from: changes.mapPos(place.from, -1), to: changes.mapPos(place.to, 1) }
    if (place.from === place.to) {
      const isAfter = own.some(({ order, to }) => order < place.order && to === place.from)
      const at = changes.mapPos(place.from, isAfter ? 1 : -1)
      return { ...place, from: at, to: at }
    }
    const from = changes.mapPos(place.from, inside.some((stop) => stop.from === place.from) ? -1 : 1)
    const to = changes.mapPos(place.to, inside.some((stop) => stop.to === place.to) ? 1 : -1)
    return { ...place, from, to: Math.max(from, to) }
  })
  return { ...session, places }
}

const holds = (places: ReadonlyArray<Place>, ranges: ReadonlyArray<SelectionRange>) =>
  ranges.every((range) => places.some(({ from, to }) => from <= range.from && range.to <= to))

const OWN_EVENTS = ['input', 'delete', 'undo', 'redo']

// A stop holds what replaces it, so text from elsewhere (the disk, a formatter, another view) would be the next to go.
const isInterrupted = (session: Session, transaction: Transaction) => {
  const isOwn = OWN_EVENTS.some((event) => transaction.isUserEvent(event))
  let found = false
  transaction.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    found ||= isOwn
      ? inserted.length > 0 && activePlaces(session).some((place) => from <= place.from && place.to < to)
      : session.places.some((place) => from <= place.to && place.from <= to)
  }, true)
  return found
}

const isCollapsed = ({ places }: Session) => places.every(({ from, to }) => from === places[0]?.from && to === from)

// Null once the cursor is outside every stop, or the snippet itself was taken back.
const followed = (session: Session, state: EditorState): Session | null => {
  const { ranges } = state.selection
  if (holds(activePlaces(session), ranges)) return session
  const active = session.numbers.findIndex(
    (number) =>
      number !== 0 &&
      holds(
        session.places.filter((place) => place.number === number),
        ranges
      )
  )
  return active === -1 ? null : { ...session, active }
}

class StopWidget extends WidgetType {
  override eq() {
    return true
  }
  toDOM() {
    const mark = document.createElement('span')
    mark.className = 'cm-snippet-stop'
    mark.setAttribute('aria-hidden', 'true')
    return mark
  }
  override ignoreEvent() {
    return false
  }
}

const emptyStop = Decoration.widget({ widget: new StopWidget(), side: 1 })
const filledStop = Decoration.mark({ class: 'cm-snippet-field' })

const marksOf = (all: ReadonlyArray<Session>): DecorationSet => {
  const ranges: Array<Range<Decoration>> = []
  for (const session of all)
    for (const { number, from, to } of session.places) {
      if (from < to) ranges.push(filledStop.range(from, to))
      else if (number !== activeNumber(session)) ranges.push(emptyStop.range(from))
    }
  return RangeSet.of(ranges, true)
}

const begin = StateEffect.define<Session>({ map: mapSession })
const goTo = StateEffect.define<number>()
const leave = StateEffect.define<'one' | 'all'>()

// A snippet put into a stop of another one is done first.
const sessions = StateField.define<ReadonlyArray<Session>>({
  create: () => [],
  update: (before, transaction) => {
    let next = before
    if (transaction.docChanged)
      next = next.flatMap((session) => {
        if (isInterrupted(session, transaction)) return []
        const mapped = mapSession(session, transaction.changes)
        return isCollapsed(mapped) && !isCollapsed(session) ? [] : [mapped]
      })
    for (const effect of transaction.effects) {
      if (effect.is(begin)) next = [...next, effect.value]
      else if (effect.is(leave)) next = effect.value === 'all' ? [] : next.slice(0, -1)
      else if (effect.is(goTo))
        next = next.map((item, at) => (at === next.length - 1 ? { ...item, active: effect.value } : item))
    }
    if (next.length === 0 || (!transaction.docChanged && !transaction.selection)) return next
    while (next.length > 0) {
      const last = next[next.length - 1]
      const kept = last ? followed(last, transaction.state) : null
      if (kept) return kept === last ? next : [...next.slice(0, -1), kept]
      next = next.slice(0, -1)
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field, marksOf)
})

const current = (state: EditorState) => state.field(sessions, false)?.at(-1) ?? null

export const isFillingSnippet = (state: EditorState) => current(state) !== null

const selectionOf = (places: ReadonlyArray<Pick<Place, 'from' | 'to'>>) =>
  EditorSelection.create(places.map(({ from, to }) => EditorSelection.range(from, to)))

const showChoices = (view: EditorView) => {
  const session = current(view.state)
  if (session && activePlaces(session).some(({ choices }) => choices)) startCompletion(view)
}

// What a stop's transform makes of the text typed into it is written once the stop is left.
const transformsOf = (state: EditorState, session: Session) => {
  const budget = newBudget()
  return activePlaces(session).flatMap(({ from, to, transform }) => {
    const text = state.sliceDoc(from, to)
    const insert = transform ? transformed(text, transform, budget) : text
    return insert === text ? [] : [{ from, to, insert }]
  })
}

export const moveInSnippet = (step: 1 | -1) => (view: EditorView) => {
  const { state } = view
  const session = current(state)
  if (!session) return false
  const index = session.active + step
  if (index < 0) return true
  const changes = state.changes(step === 1 ? transformsOf(state, session) : [])
  const next = mapSession(session, changes)
  const number = next.numbers[index]
  const isLast = index === next.numbers.length - 1
  const spec: TransactionSpec = {
    changes,
    selection: selectionOf(next.places.filter((place) => place.number === number)),
    effects: isLast ? leave.of('one') : goTo.of(index),
    scrollIntoView: true,
    userEvent: changes.empty ? 'select' : 'input.snippet'
  }
  view.dispatch(spec)
  if (!isLast) showChoices(view)
  return true
}

export const leaveSnippet = (view: EditorView) => {
  if (!current(view.state)) return false
  view.dispatch({ effects: leave.of('all'), selection: EditorSelection.cursor(view.state.selection.main.head) })
  return true
}

type Target = { from: number; to: number }

type Insertion = {
  snippet: string | ReadonlyArray<ReadonlyArray<SnippetPart>>
  targets: ReadonlyArray<Target>
  variable: (name: string, target: Target, index: number) => string | undefined
  // Edits elsewhere that belong to it, such as an import.
  extra?: ReadonlyArray<Target & { insert: string }>
  annotations?: TransactionSpec['annotations']
}

const leading = (text: string) => /^[\t ]*/.exec(text)?.[0] ?? ''

export const insertSnippet = (view: EditorView, { snippet, targets, variable, extra = [], annotations }: Insertion) => {
  const { state } = view
  if (state.readOnly) return false
  const all = typeof snippet === 'string' ? [parseSnippet(snippet)] : snippet
  const budget = newBudget()
  const resolved = targets.map((target, index) => {
    const line = state.doc.lineAt(target.from)
    const base = leading(line.text.slice(0, target.from - line.from))
    return resolveSnippet(all[index % all.length] ?? [], {
      base,
      unit: state.facet(indentUnit),
      variable: (name) => variable(name, target, index),
      budget
    })
  })
  if (resolved.includes(null)) {
    toast.info(t`This snippet makes too much text`)
    return true
  }
  const changes = state.changes([
    ...extra,
    ...targets.map(({ from, to }, index) => ({ from, to, insert: state.toText(resolved[index]?.text ?? '') }))
  ])
  const places = targets.flatMap(({ from }, copy) => {
    const start = changes.mapPos(from, -1)
    return (resolved[copy]?.stops ?? []).map((stop) => ({
      ...stop,
      copy,
      from: start + stop.from,
      to: start + stop.to
    }))
  })
  const numbers = [...new Set(places.map(({ number }) => number))].toSorted((a, b) => (a || Infinity) - (b || Infinity))
  const session: Session = { places, numbers, active: 0 }
  view.dispatch({
    changes,
    selection: selectionOf(activePlaces(session)),
    effects: numbers.length > 1 ? begin.of(session) : [],
    annotations,
    scrollIntoView: true,
    userEvent: 'input.complete'
  })
  showChoices(view)
  return true
}

const shownChoices = (choices: ReadonlyArray<string>, typed: string) => {
  const matching = choices.filter((choice) => choice.toLowerCase().startsWith(typed.toLowerCase()))
  return choices.includes(typed) || matching.length === 0 ? choices : matching
}

export const isChoosing = (state: EditorState) => {
  const session = current(state)
  return session !== null && activePlaces(session).some(({ choices }) => choices)
}

export const choiceCompletions = ({ state, pos }: CompletionContext): CompletionResult | null => {
  const session = current(state)
  const place = session && activePlaces(session).find(({ from, to }) => from <= pos && pos <= to)
  if (!place?.choices) return null
  return {
    from: place.from,
    to: place.to,
    filter: false,
    options: shownChoices(place.choices, state.sliceDoc(place.from, place.to)).map((label) => ({
      label,
      type: 'enum',
      apply: (view) => {
        const now = current(view.state)
        if (!now || !isChoosing(view.state)) return
        const changes = view.state.changes(activePlaces(now).map(({ from, to }) => ({ from, to, insert: label })))
        view.dispatch({
          changes,
          selection: selectionOf(
            activePlaces(now).map(({ from }) => {
              const end = changes.mapPos(from, -1) + label.length
              return { from: end, to: end }
            })
          ),
          userEvent: 'input.complete'
        })
      }
    }))
  }
}

const theme = EditorView.baseTheme({
  '.cm-snippet-field': {
    backgroundColor: 'color-mix(in srgb, var(--ring) 14%, transparent)',
    borderRadius: '2px'
  },
  '.cm-snippet-stop': {
    display: 'inline-block',
    width: '0',
    height: '1em',
    verticalAlign: 'text-top',
    borderLeft: '2px solid color-mix(in srgb, var(--ring) 45%, transparent)',
    marginRight: '-2px'
  }
})

export const snippetSessions: Extension = [
  sessions,
  Prec.highest(
    keymap.of([
      { key: 'Tab', run: moveInSnippet(1), shift: moveInSnippet(-1) },
      { key: 'Escape', run: leaveSnippet }
    ])
  ),
  theme
]
