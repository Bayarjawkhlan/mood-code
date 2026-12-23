import type { Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { revert, stage } from './actions'
import { changesField, currentChanges, gitView, setChanges, trackChanges } from './change-marks'
import { hunkAt, hunkAtPos, rangesOf } from './changes'
import type { Changes } from './changes'
import { isPickEmpty, pickHunks, pickLines } from './lines'

type Target = { path: string; docId: string }

const buttonOf = (action: 'stage' | 'revert') => {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'cm-chunk-choice'
  button.dataset.action = action
  // Reached with the keyboard through the buttons above the diff and their keys; ⇥ indents in here.
  button.tabIndex = -1
  return button
}

class HunkButtons extends WidgetType {
  constructor(
    readonly target: Target,
    readonly isStaged: boolean,
    // For lines removed after the last one, which share its line with the change before it.
    readonly isPastEnd: boolean
  ) {
    super()
  }

  eq(other: HunkButtons) {
    const isSame = other.isStaged === this.isStaged && other.isPastEnd === this.isPastEnd
    return isSame && other.target.docId === this.target.docId
  }

  ignoreEvent() {
    return true
  }

  toDOM(view: EditorView) {
    const place = document.createElement('span')
    place.className = 'cm-hunkButtons'
    place.dataset.staged = String(this.isStaged)
    if (this.isPastEnd) place.dataset.pastEnd = ''
    place.contentEditable = 'false'
    const box = document.createElement('span')
    box.className = 'cm-hunkButtonsBox'
    const buttons = [buttonOf('stage'), buttonOf('revert')]
    box.append(...buttons)
    place.append(box)
    for (const button of buttons) {
      // Keeps the selection, which says which lines are meant.
      button.addEventListener('mousedown', (event) => event.preventDefault())
      button.addEventListener('click', () => act(view, this.target, place, button.dataset.action === 'stage'))
    }
    return place
  }
}

// The lines of the selection inside the change, else the whole change.
const pickIn = (view: EditorView, changes: Changes, index: number) => {
  const hunk = changes.hunks[index]
  if (!hunk) return null
  const { doc, selection } = view.state
  const lines = pickLines([hunk], 'shown', rangesOf(doc, selection), doc.lines)
  const isLines =
    !isPickEmpty(lines) && lines.old.size + lines.shown.size < hunk.toA - hunk.fromA + hunk.toB - hunk.fromB
  return { picked: isLines ? lines : pickHunks([hunk]), isLines, isStaged: changes.staged[index] === true }
}

const indexAt = (view: EditorView, changes: Changes, pos: number) =>
  hunkAt(changes.hunks, view.state.doc.lineAt(pos).number - 1)

const indexOf = (view: EditorView, changes: Changes, place: HTMLElement) =>
  'pastEnd' in place.dataset ? changes.hunks.length - 1 : indexAt(view, changes, view.posAtDOM(place))

const act = (view: EditorView, target: Target, place: HTMLElement, isStage: boolean) => {
  const changes = currentChanges(view.state, target.path)
  if (!changes) return
  const pick = pickIn(view, changes, indexOf(view, changes, place))
  if (!pick) return
  if (isStage) void stage(target, changes, pick.picked, !pick.isStaged)
  else void revert(target, changes, pick.picked)
}

const decorationsOf = (target: Target, changes: Changes | null | undefined): DecorationSet => {
  if (!changes) return Decoration.none
  const { doc } = changes
  return Decoration.set(
    changes.hunks.map(({ fromB }, index) => {
      const line = doc.line(Math.min(fromB + 1, doc.lines))
      const widget = new HunkButtons(target, changes.staged[index] === true, fromB === doc.lines)
      return Decoration.widget({ widget, side: 1 }).range(line.to)
    }),
    true
  )
}

// Lets the side with the old lines light up the buttons, which stand on the other side.
type OldSide = { hover: (line: number | null) => void }

const createPlugin = (view: EditorView, target: Target, oldSide: OldSide) => {
  let hovered: number | null = null

  const label = () => {
    const changes = view.state.field(changesField, false)?.changes
    if (!changes || changes.doc !== view.state.doc) return
    const current = hunkAtPos(changes.hunks, view.state.doc, view.state.selection.main.head)
    for (const place of view.contentDOM.querySelectorAll<HTMLElement>('.cm-hunkButtons')) {
      const index = indexOf(view, changes, place)
      const pick = pickIn(view, changes, index)
      if (!pick) continue
      const [stageButton, revertButton] = place.querySelectorAll('button')
      const stageLabel = pick.isStaged
        ? pick.isLines
          ? t`Unstage lines`
          : t`Unstage`
        : pick.isLines
          ? t`Stage lines`
          : t`Stage`
      if (stageButton) stageButton.textContent = stageLabel
      if (revertButton) revertButton.textContent = pick.isLines ? t`Discard lines` : t`Discard`
      place.classList.toggle('cm-hunkButtons-shown', index === current || index === hovered)
    }
  }

  const refresh = () => view.requestMeasure({ key: label, read: () => null, write: label })

  const hover = (index: number | null) => {
    if (index === hovered) return
    hovered = index
    refresh()
  }

  const handleMove = (event: MouseEvent) => {
    const changes = view.state.field(changesField, false)?.changes
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
    const index = changes?.doc === view.state.doc ? indexAt(view, changes, pos) : -1
    hover(index === -1 ? null : index)
  }

  const handleLeave = () => hover(null)

  oldSide.hover = (line) => {
    const changes = view.state.field(changesField, false)?.changes
    const index = line === null ? -1 : (changes?.hunks.findIndex(({ fromA, toA }) => fromA <= line && line < toA) ?? -1)
    hover(index === -1 ? null : index)
  }

  const handleScroll = () => view.scrollDOM.style.setProperty('--hunk-buttons-shift', `${view.scrollDOM.scrollLeft}px`)

  view.scrollDOM.addEventListener('scroll', handleScroll, { passive: true })
  view.dom.addEventListener('mousemove', handleMove)
  view.dom.addEventListener('mouseleave', handleLeave)
  refresh()

  return {
    decorations: decorationsOf(target, view.state.field(changesField, false)?.changes),
    update(update: ViewUpdate) {
      const isCompared = update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(setChanges))
      )
      if (isCompared) this.decorations = decorationsOf(target, update.state.field(changesField).changes)
      else if (update.docChanged) this.decorations = this.decorations.map(update.changes)
      if (isCompared || update.selectionSet || update.viewportChanged) refresh()
    },
    destroy: () => {
      view.scrollDOM.removeEventListener('scroll', handleScroll)
      view.dom.removeEventListener('mousemove', handleMove)
      view.dom.removeEventListener('mouseleave', handleLeave)
    }
  }
}

const theme = EditorView.theme({
  // No room of its own, so the cursor and the text stay where they are without it.
  '.cm-hunkButtons': { display: 'inline-block', width: '0', height: '0' },
  '.cm-hunkButtonsBox': {
    position: 'absolute',
    right: 'calc(6px - var(--hunk-buttons-shift, 0px))',
    zIndex: '1',
    display: 'flex',
    marginTop: '-1.35em',
    opacity: '0',
    pointerEvents: 'none',
    transition: 'opacity 100ms'
  },
  '.cm-hunkButtons-shown .cm-hunkButtonsBox': { opacity: '1', pointerEvents: 'auto' }
})

export const changesInDiff = (path: string, docId: string): { old: Extension; shown: Extension } => {
  const oldSide: OldSide = { hover: () => {} }
  return {
    old: [
      gitView.of({ path, docId, side: 'old' }),
      EditorView.domEventHandlers({
        mousemove: (event, view) =>
          oldSide.hover(
            view.state.doc.lineAt(view.posAtCoords({ x: event.clientX, y: event.clientY }, false)).number - 1
          ),
        mouseleave: () => oldSide.hover(null)
      })
    ],
    shown: [
      gitView.of({ path, docId, side: 'shown' }),
      trackChanges(path, () => {}),
      ViewPlugin.define((view) => createPlugin(view, { path, docId }, oldSide), {
        decorations: (plugin) => plugin.decorations
      }),
      theme
    ]
  }
}
