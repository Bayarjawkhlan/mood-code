import { StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { create } from 'zustand'
import type { Hunk } from '@/features/editor/merge'
import { renderInto } from '@/features/language-server/render'
import { headLines } from './base'
import { changeMarks, currentChanges } from './change-marks'
import { hunkAt, hunkFrom, posOfHunk } from './changes'
import type { Changes } from './changes'
import { ChangePanel } from './components/change-panel'
import { fitToView } from './fit'

// The panel stands at `pos`; `start` is where its change starts. Two changes can have one line between them, so `pos`
// does not say which one is meant.
type Place = { id: number; pos: number; side: 1 | -1; start: number; path: string }

export type PanelInfo = {
  number: number
  count: number
  before: string
  removed: number
  added: number
  isStaged: boolean
}

export const useChangePanel = create<{ byId: Record<number, PanelInfo | undefined> }>()(() => ({ byId: {} }))

const setPlace = StateEffect.define<Place | null>()

let panelCount = 0

const cleanups = new WeakMap<HTMLElement, () => void>()

class PanelWidget extends WidgetType {
  constructor(readonly place: Place) {
    super()
  }

  eq(other: PanelWidget) {
    return other.place.id === this.place.id
  }

  get estimatedHeight() {
    return 120
  }

  ignoreEvent() {
    return true
  }

  toDOM(view: EditorView) {
    const dom = document.createElement('div')
    dom.className = 'cm-changePanel'
    dom.contentEditable = 'false'
    const { id, path } = this.place
    const release = fitToView(view, dom)
    const unmount = renderInto(dom, <ChangePanel id={id} path={path} view={view} />)
    cleanups.set(dom, () => {
      release()
      unmount()
    })
    return dom
  }

  destroy(dom: HTMLElement) {
    cleanups.get(dom)?.()
    cleanups.delete(dom)
  }
}

const decorationsOf = (place: Place | null): DecorationSet =>
  place
    ? Decoration.set([
        Decoration.widget({ widget: new PanelWidget(place), block: true, side: place.side }).range(place.pos)
      ])
    : Decoration.none

const panelField = StateField.define<{ place: Place | null; decorations: DecorationSet }>({
  create: () => ({ place: null, decorations: Decoration.none }),
  update: (value, transaction) => {
    for (const effect of transaction.effects) {
      if (effect.is(setPlace)) return { place: effect.value, decorations: decorationsOf(effect.value) }
    }
    if (!value.place || !transaction.docChanged) return value
    const { pos, start } = value.place
    const { changes } = transaction
    const place = { ...value.place, pos: changes.mapPos(pos, 1), start: changes.mapPos(start, -1) }
    return { place, decorations: value.decorations.map(transaction.changes) }
  },
  provide: (field) => EditorView.decorations.from(field, ({ decorations }) => decorations)
})

const theme = EditorView.theme({
  '.cm-changePanel': {
    position: 'sticky',
    boxSizing: 'border-box',
    borderTop: '1px solid var(--border)',
    borderBottom: '1px solid var(--border)',
    backgroundColor: 'var(--background)',
    fontFamily: 'var(--font-sans)',
    whiteSpace: 'normal',
    cursor: 'default'
  }
})

const placeOf = (view: EditorView) => view.state.field(panelField, false)?.place ?? null

const infoOf = (changes: Changes, index: number, { fromA, toA, fromB, toB }: Hunk): PanelInfo => ({
  number: index + 1,
  count: changes.hunks.length,
  before: headLines(changes.base).slice(fromA, toA).join('\n'),
  removed: toA - fromA,
  added: toB - fromB,
  isStaged: changes.staged[index] === true
})

// Under the last line of the change; removed lines stand where they were.
const spotOf = ({ state: { doc } }: EditorView, hunk: Hunk): Pick<Place, 'pos' | 'side' | 'start'> => {
  const start = posOfHunk(doc, hunk)
  return hunk.toB === 0 ? { pos: 0, side: -1, start } : { pos: doc.line(hunk.toB).to, side: 1, start }
}

const forget = (id: number) => useChangePanel.setState(({ byId: { [id]: _gone, ...byId } }) => ({ byId }))

export const closeChangePanel = (view: EditorView) => {
  const place = placeOf(view)
  if (!place) return false
  const hadFocus = view.dom.querySelector('.cm-changePanel')?.contains(document.activeElement) === true
  view.dispatch({ effects: setPlace.of(null) })
  forget(place.id)
  if (hadFocus) view.focus()
  return true
}

export const changeInPanel = (view: EditorView, path: string) => {
  const place = placeOf(view)
  const changes = currentChanges(view.state, path)
  if (!place || !changes) return null
  const index = hunkFrom(changes.hunks, view.state.doc, place.start)
  const hunk = changes.hunks[index]
  return hunk ? { changes, index, hunk } : null
}

export const openChange = (view: EditorView, path: string, index: number) => {
  const changes = currentChanges(view.state, path)
  const hunk = changes?.hunks[index]
  if (!changes || !hunk) return
  const before = placeOf(view)
  const id = ++panelCount
  useChangePanel.setState(({ byId }) => ({ byId: { ...byId, [id]: infoOf(changes, index, hunk) } }))
  const place = { id, path, ...spotOf(view, hunk) }
  view.dispatch({
    selection: { anchor: place.start },
    effects: [setPlace.of(place), EditorView.scrollIntoView(place.start, { y: 'nearest', yMargin: 120 })]
  })
  if (before) forget(before.id)
  // The panel is only there once the view has drawn it.
  requestAnimationFrame(() => {
    const panel = view.dom.querySelector<HTMLElement>('.cm-changePanel [data-change-panel]')
    panel?.focus({ preventScroll: true })
    view.dispatch({ effects: EditorView.scrollIntoView(place.pos, { y: 'nearest', yMargin: 160 }) })
  })
}

// Follows its change as the text and the commit move on, and closes once there is none left.
const followPanel = (view: EditorView, changes: Changes | null) => {
  const place = placeOf(view)
  if (!place) return
  const index = changes ? hunkFrom(changes.hunks, view.state.doc, place.start) : -1
  const hunk = changes?.hunks[index]
  if (!changes || !hunk) {
    closeChangePanel(view)
    return
  }
  useChangePanel.setState(({ byId }) => ({ byId: { ...byId, [place.id]: infoOf(changes, index, hunk) } }))
  const spot = spotOf(view, hunk)
  if (spot.pos !== place.pos || spot.side !== place.side || spot.start !== place.start)
    view.dispatch({ effects: setPlace.of({ ...place, ...spot }) })
}

const toggleAt = (view: EditorView, path: string, line: number) => {
  const changes = currentChanges(view.state, path)
  if (!changes) return
  const index = hunkAt(changes.hunks, line)
  if (changeInPanel(view, path)?.index === index) closeChangePanel(view)
  else openChange(view, path, index)
}

export const changesInFile = (path: string): Extension => [
  changeMarks(path, { onCompared: followPanel, onClick: (view, line) => toggleAt(view, path, line) }),
  panelField,
  theme
]
