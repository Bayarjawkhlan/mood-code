import { StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { useSettings } from '@/features/settings/store'
import { longAgo } from '@/lib/dates'
import type { GitBlamedCommit } from '@/lib/ipc'
import { baseOf } from './base'
import { blameLine, stopBlame } from './blame'
import { currentChanges } from './change-marks'
import { closeCardSoon, keepCard, openCard } from './commit-tooltip'
import { committedLine } from './lines'
import { useGitEditor } from './store'

const REST_MS = 400
const HOVER_MS = 350
const MAX_SUMMARY = 72

type Shown = { commit: GitBlamedCommit; root: string; path: string }

class BlameText extends WidgetType {
  constructor(readonly shown: Shown) {
    super()
  }

  eq(other: BlameText) {
    return other.shown.commit.id === this.shown.commit.id
  }

  toDOM(view: EditorView) {
    const { author, time, summary } = this.shown.commit
    const dom = document.createElement('span')
    dom.className = 'cm-lineBlame'
    dom.setAttribute('aria-hidden', 'true')
    const text = document.createElement('span')
    const cut = summary.length > MAX_SUMMARY ? `${summary.slice(0, MAX_SUMMARY)}…` : summary
    text.textContent = `${author}, ${longAgo(time * 1000, Date.now())} · ${cut}`
    dom.append(text)
    let timer: ReturnType<typeof setTimeout> | undefined
    text.addEventListener('mouseenter', () => {
      keepCard(view)
      timer = setTimeout(() => {
        if (dom.isConnected) openCard(view, view.posAtDOM(dom), { ...this.shown, hasFocus: false })
      }, HOVER_MS)
    })
    text.addEventListener('mouseleave', () => {
      clearTimeout(timer)
      closeCardSoon(view)
    })
    return dom
  }
}

const setBlame = StateEffect.define<{ pos: number; shown: Shown } | null>()

const blameField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, transaction) => {
    for (const effect of transaction.effects) {
      if (!effect.is(setBlame)) continue
      if (!effect.value) return Decoration.none
      const { pos, shown } = effect.value
      return Decoration.set([Decoration.widget({ widget: new BlameText(shown), side: 1 }).range(pos)])
    }
    if (value === Decoration.none) return value
    // Gone with the first key, back once the cursor rests.
    if (transaction.docChanged) return Decoration.none
    if (!transaction.selection) return value
    const lineAt = (state: EditorState) => state.doc.lineAt(state.selection.main.head).from
    return lineAt(transaction.state) === lineAt(transaction.startState) ? value : Decoration.none
  },
  provide: (field) => EditorView.decorations.from(field)
})

let count = 0

// The commit of the line at the cursor. Null for a line that is not committed, or once the cursor is elsewhere.
export const commitAtCursor = async (view: EditorView, path: string, lane: string): Promise<Shown | null> => {
  const { state } = view
  const changes = currentChanges(state, path)
  if (!changes || changes.base.head === null) return null
  const line = state.doc.lineAt(state.selection.main.head).number - 1
  const before = committedLine(changes.hunks)(line)
  if (before === null) return null
  const commit = await blameLine(lane, changes.base, before + 1)
  const isSamePlace =
    view.state.doc === state.doc && view.state.doc.lineAt(view.state.selection.main.head).number === line + 1
  return commit && isSamePlace ? { commit, root: changes.base.root, path } : null
}

const createPlugin = (view: EditorView, path: string) => {
  const lane = `line ${++count}`
  let timer: ReturnType<typeof setTimeout> | undefined
  let isReading = false
  let isOver = false

  const show = async () => {
    const { state } = view
    const line = state.doc.lineAt(state.selection.main.head)
    if (!useSettings.getState().editorBlame || !state.selection.main.empty || line.text.trim() === '') return
    isReading = true
    try {
      const shown = await commitAtCursor(view, path, lane)
      if (!isOver && shown) view.dispatch({ effects: setBlame.of({ pos: line.to, shown }) })
    } catch (error) {
      // Nobody asked for it, so a file without a readable history just shows none.
      console.error('Could not read who changed this line', error)
    } finally {
      isReading = false
    }
  }

  const showSoon = () => {
    clearTimeout(timer)
    if (isReading) stopBlame(lane)
    if (useSettings.getState().editorBlame) timer = setTimeout(() => void show(), REST_MS)
  }

  const stopBase = useGitEditor.subscribe((state, before) => {
    if (state.bases[path] !== before.bases[path]) showSoon()
  })
  const stopSettings = useSettings.subscribe((state, before) => {
    if (state.editorBlame === before.editorBlame) return
    if (state.editorBlame) showSoon()
    else view.dispatch({ effects: setBlame.of(null) })
  })
  if (baseOf(path)) showSoon()

  return {
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet) showSoon()
    },
    destroy: () => {
      isOver = true
      clearTimeout(timer)
      if (isReading) stopBlame(lane)
      stopBase()
      stopSettings()
    }
  }
}

const theme = EditorView.theme({
  // Takes no width, so a long line does not wrap or scroll further because of it.
  '.cm-lineBlame': { display: 'inline-block', width: '0', whiteSpace: 'pre', userSelect: 'none', verticalAlign: 'top' },
  '.cm-lineBlame > span': {
    paddingLeft: '3ch',
    color: 'var(--muted-foreground)',
    fontFamily: 'var(--font-sans)',
    fontSize: '0.92em',
    cursor: 'default'
  },
  '.cm-content.cm-lineWrapping': { overflowX: 'clip' }
})

export const blameOfLine = (path: string): Extension => [
  blameField,
  ViewPlugin.define((view) => createPlugin(view, path)),
  theme
]
