import { StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { create } from 'zustand'
import type { Hunk } from '@/features/editor/merge'
import { renderInto } from '@/features/language-server/render'
import { headLines } from './base'
import { changeMarks, currentChanges } from './change-marks'
import { hunkAt } from './changes'
import type { Changes } from './changes'
import { ChangePanel } from './components/change-panel'

type Place = { id: number; pos: number; side: 1 | -1; path: string }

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
    const fit = () => {
      const gutters = view.scrollDOM.querySelector<HTMLElement>(':scope > .cm-gutters')?.offsetWidth ?? 0
      dom.style.left = `${gutters}px`
      dom.style.width = `${view.scrollDOM.clientWidth - gutters}px`
    }
    const observer = new ResizeObserver(() => {
      fit()
      view.requestMeasure()
    })
    observer.observe(view.scrollDOM)
    observer.observe(dom)
    fit()
    const unmount = renderInto(dom, <ChangePanel id={id} path={path} view={view} />)
    cleanups.set(dom, () => {
      observer.disconnect()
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
    const place = { ...value.place, pos: transaction.changes.mapPos(value.place.pos, 1) }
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

const lineOf = (view: EditorView, { pos }: Place) =>
  view.state.doc.lineAt(Math.min(pos, view.state.doc.length)).number - 1

const infoOf = (changes: Changes, index: number, { fromA, toA, fromB, toB }: Hunk): PanelInfo => ({
  number: index + 1,
  count: changes.hunks.length,
  before: headLines(changes.base).slice(fromA, toA).join('\n'),
  removed: toA - fromA,
  added: toB - fromB,
  isStaged: changes.staged[index] === true
})

// Under the last line of the change; removed lines stand where they were.
const spotOf = (view: EditorView, { toB }: Hunk): Pick<Place, 'pos' | 'side'> =>
  toB === 0 ? { pos: 0, side: -1 } : { pos: view.state.doc.line(toB).to, side: 1 }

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
  const index = hunkAt(changes.hunks, lineOf(view, place))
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
  const at = view.state.doc.line(Math.min(hunk.fromB + 1, view.state.doc.lines)).from
  view.dispatch({
    selection: { anchor: at },
    effects: [setPlace.of(place), EditorView.scrollIntoView(at, { y: 'nearest', yMargin: 120 })]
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
  const index = changes ? hunkAt(changes.hunks, lineOf(view, place)) : -1
  const hunk = changes?.hunks[index]
  if (!changes || !hunk) {
    closeChangePanel(view)
    return
  }
  useChangePanel.setState(({ byId }) => ({ byId: { ...byId, [place.id]: infoOf(changes, index, hunk) } }))
  const spot = spotOf(view, hunk)
  if (spot.pos !== place.pos || spot.side !== place.side) view.dispatch({ effects: setPlace.of({ ...place, ...spot }) })
}

const toggleAt = (view: EditorView, path: string, line: number) => {
  const changes = currentChanges(view.state, path)
  if (!changes) return
  const index = hunkAt(changes.hunks, line)
  const place = placeOf(view)
  if (place && hunkAt(changes.hunks, lineOf(view, place)) === index) closeChangePanel(view)
  else openChange(view, path, index)
}

export const changesInFile = (path: string): Extension => [
  changeMarks(path, { onCompared: followPanel, onClick: (view, line) => toggleAt(view, path, line) }),
  panelField,
  theme
]
