import { EditorSelection, Prec } from '@codemirror/state'
import type { EditorState, Extension, Text } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, keymap, showPanel } from '@codemirror/view'
import type { DecorationSet, Panel, ViewUpdate } from '@codemirror/view'
import { renderInto } from '@/features/language-server/render'
import { ipc } from '@/lib/ipc'
import { FindBar } from './components/find-bar'
import { countOf, firstFrom, indexOfMark, markAt, stepFrom } from './find-marks'
import { byFind, findField, findStateOf, lastFindAsk, queryOf, setFind, setFound } from './find-state'
import type { FindAsk, FindState } from './find-state'

const TYPED_DELAY_MS = 40
const EDITED_DELAY_MS = 150
const MAX_SEED = 200
const MAX_RULER_MARKS = 400

const matchMark = Decoration.mark({ class: 'cm-find-match' })
const currentMark = Decoration.mark({ class: 'cm-find-current' })
const scopeLine = Decoration.line({ class: 'cm-find-scope' })

let nextId = 0

const rangesOf = (ranges: FindState['scope']): Array<[number, number]> =>
  ranges?.map(({ from, to }): [number, number] => [from, to]) ?? []

export const currentIndex = (state: EditorState) => {
  const { marks } = findStateOf(state)
  const { from, to } = state.selection.main
  return indexOfMark(marks, from, to)
}

const select = (view: EditorView, at: number, start?: number) => {
  const { from, to } = markAt(findStateOf(view.state).marks, at)
  view.dispatch({
    selection: EditorSelection.single(from, to),
    annotations: byFind.of(true),
    effects: [
      EditorView.scrollIntoView(EditorSelection.range(from, to), { y: 'center' }),
      setFind.of({ start: start ?? from })
    ],
    userEvent: 'select.search'
  })
}

class Finder {
  readonly bar = ++nextId
  readonly ruler = document.createElement('div')
  decorations: DecorationSet
  timer: ReturnType<typeof setTimeout> | undefined
  runId = 0
  // What to do once the matches of the new question are there: show the first one, or go a step.
  after: 'show' | 1 | -1 | null = null

  constructor(readonly view: EditorView) {
    this.ruler.className = 'cm-find-ruler'
    this.ruler.setAttribute('aria-hidden', 'true')
    view.dom.append(this.ruler)
    this.decorations = this.decorate()
    this.drawRuler()
    if (findStateOf(view.state).status === 'searching') this.schedule(0)
  }

  update(update: ViewUpdate) {
    const before = findStateOf(update.startState)
    const now = findStateOf(update.state)
    if (now === before && !now.isOpen) return
    const isNewQuestion = now.ask !== before.ask || now.scope !== before.scope || now.isReplacing !== before.isReplacing
    if (!now.isOpen) this.stop()
    else if (now.status === 'searching' && (isNewQuestion || !before.isOpen)) this.schedule(TYPED_DELAY_MS)
    else if (now.status === 'searching' && update.docChanged) this.schedule(EDITED_DELAY_MS)
    if (now !== before || update.viewportChanged || update.selectionSet) this.decorations = this.decorate()
    if (now.marks !== before.marks || now.isOpen !== before.isOpen || update.geometryChanged) this.drawRuler()
  }

  stop() {
    clearTimeout(this.timer)
    this.runId = 0
    this.after = null
  }

  schedule(delay: number) {
    clearTimeout(this.timer)
    this.runId = 0
    this.timer = setTimeout(() => void this.run(), delay)
  }

  async run() {
    const { state } = this.view
    const asked = findStateOf(state)
    const id = ++nextId
    this.runId = id
    try {
      const outcome = await ipc.findInText(this.bar, id, queryOf(asked), state.doc.toString(), rangesOf(asked.scope))
      if (this.runId !== id) return
      if (outcome.type === 'marks') {
        this.found({ status: 'ready', problem: null, marks: outcome.marks, hasMore: outcome.more })
      } else if (outcome.type === 'problem') {
        this.found({ status: 'ready', problem: outcome.problem, marks: [], hasMore: false })
      } else {
        this.found({ status: 'slow', problem: null, marks: [], hasMore: false })
      }
    } catch (error) {
      if (this.runId === id) this.found({ status: 'ready', marks: [], hasMore: false })
      console.error('Could not search the file', error)
    }
  }

  found(found: Pick<FindState, 'status' | 'marks' | 'hasMore'> & { problem?: FindState['problem'] }) {
    const { after, view } = this
    this.after = null
    view.dispatch({ effects: setFound.of(found) })
    if (after === 1 || after === -1) this.step(after)
    else if (after === 'show' && found.marks.length > 0) {
      const { start } = findStateOf(view.state)
      select(view, firstFrom(found.marks, start) % countOf(found.marks), start)
    }
  }

  step(step: 1 | -1) {
    const { state } = this.view
    const { marks, status } = findStateOf(state)
    if (status === 'searching') {
      this.after = step
      return
    }
    const at = stepFrom(marks, state.selection.main.from, state.selection.main.to, step)
    if (at !== -1) select(this.view, at)
  }

  decorate() {
    const { state, visibleRanges } = this.view
    const { isOpen, marks, scope } = findStateOf(state)
    if (!isOpen) return Decoration.none
    const { from: selectedFrom, to: selectedTo } = state.selection.main
    const drawn = []
    for (const { from, to } of visibleRanges) {
      for (let at = Math.max(firstFrom(marks, from) - 1, 0); at < countOf(marks); at++) {
        const mark = markAt(marks, at)
        if (mark.from > to) break
        if (mark.to <= mark.from) continue
        const isCurrent = mark.from === selectedFrom && mark.to === selectedTo
        drawn.push((isCurrent ? currentMark : matchMark).range(mark.from, mark.to))
      }
      for (const range of scope ?? []) {
        const end = Math.min(range.to, to)
        for (let pos = Math.max(range.from, from); pos <= end;) {
          const line = state.doc.lineAt(pos)
          drawn.push(scopeLine.range(line.from))
          pos = line.to + 1
        }
      }
    }
    return Decoration.set(drawn, true)
  }

  drawRuler() {
    const { view, ruler } = this
    const { marks, isOpen } = findStateOf(view.state)
    if (!isOpen || marks.length === 0) {
      ruler.replaceChildren()
      return
    }
    view.requestMeasure({
      key: ruler,
      read: () => {
        const height = Math.max(view.contentHeight, view.scrollDOM.clientHeight, 1)
        const places = new Set<number>()
        let lineEnd = -1
        for (let at = 0; at < countOf(findStateOf(view.state).marks); at++) {
          const { from } = markAt(findStateOf(view.state).marks, at)
          if (from <= lineEnd) continue
          const block = view.lineBlockAt(from)
          lineEnd = block.to
          places.add(Math.round((block.top / height) * MAX_RULER_MARKS))
        }
        return { places, top: view.scrollDOM.offsetTop }
      },
      write: ({ places, top }) => {
        view.dom.style.setProperty('--editor-scroll-top', `${top}px`)
        ruler.replaceChildren(
          ...[...places].map((place) => {
            const mark = document.createElement('div')
            mark.style.top = `${(place / MAX_RULER_MARKS) * 100}%`
            return mark
          })
        )
      }
    })
  }

  destroy() {
    this.stop()
    this.ruler.remove()
  }
}

const finder = ViewPlugin.fromClass(Finder, { decorations: (plugin) => plugin.decorations })

const listeners = new WeakMap<EditorView, Set<() => void>>()

export const subscribeFind = (view: EditorView, listener: () => void) => {
  const all = listeners.get(view) ?? new Set()
  listeners.set(view, all.add(listener))
  return () => {
    all.delete(listener)
  }
}

const createPanel = (view: EditorView): Panel => {
  const dom = document.createElement('div')
  let unmount = () => {}
  return {
    dom,
    top: true,
    mount: () => {
      unmount = renderInto(dom, <FindBar view={view} />)
    },
    update: (update) => {
      const isChanged = findStateOf(update.startState) !== findStateOf(update.state) || update.selectionSet
      // React may not render while CodeMirror updates.
      if (isChanged) queueMicrotask(() => listeners.get(view)?.forEach((listener) => listener()))
    },
    destroy: () => unmount()
  }
}

const isInBar = (view: EditorView) =>
  view.dom.querySelector('[data-find-bar]')?.contains(document.activeElement) === true

const seedOf = ({ selection, doc }: EditorState, { isRegex }: FindAsk) => {
  const { from, to } = selection.main
  if (from === to || to - from > MAX_SEED || doc.lineAt(from).to < to) return null
  const text = doc.sliceString(from, to)
  return isRegex ? text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') : text
}

export const openFind = (view: EditorView, isReplacing: boolean) => {
  const now = findStateOf(view.state)
  const last = now.ask.pattern === '' ? lastFindAsk() : now.ask
  const seed = isInBar(view) ? null : seedOf(view.state, last)
  const ask = seed === null || seed === last.pattern ? last : { ...last, pattern: seed }
  view.dispatch({
    effects: setFind.of({
      isOpen: true,
      isReplacing: isReplacing && !view.state.readOnly ? true : now.isOpen && now.isReplacing,
      ask,
      focusRequest: now.focusRequest + 1
    })
  })
  return true
}

export const closeFind = (view: EditorView) => {
  if (!findStateOf(view.state).isOpen) return false
  view.dispatch({ effects: setFind.of({ isOpen: false, scope: null }) })
  view.focus()
  return true
}

const stepFind = (view: EditorView, step: 1 | -1) => {
  if (!findStateOf(view.state).isOpen) openFind(view, false)
  view.plugin(finder)?.step(step)
  return true
}

export const findNext = (view: EditorView) => stepFind(view, 1)

export const findPrevious = (view: EditorView) => stepFind(view, -1)

export const askFind = (view: EditorView, change: Partial<FindAsk>) => {
  const { ask } = findStateOf(view.state)
  const plugin = view.plugin(finder)
  // Only a new question moves to its first match; a new replacement leaves the view alone.
  if (plugin && Object.keys(change).some((key) => key !== 'replacement' && key !== 'preserveCase'))
    plugin.after = 'show'
  view.dispatch({ effects: setFind.of({ ask: { ...ask, ...change } }) })
}

export const setReplacing = (view: EditorView, isReplacing: boolean) =>
  view.dispatch({ effects: setFind.of({ isReplacing }) })

export const toggleScope = (view: EditorView) => {
  const { scope, selected, start } = findStateOf(view.state)
  const { from, to } = view.state.doc.lineAt(start)
  view.dispatch({ effects: setFind.of({ scope: scope ? null : selected.length > 0 ? selected : [{ from, to }] }) })
}

export const selectAllMatches = (view: EditorView) => {
  const { marks } = findStateOf(view.state)
  if (marks.length === 0) return
  const ranges = Array.from({ length: countOf(marks) }, (_, at) => markAt(marks, at))
  const selection = EditorSelection.create(ranges.map(({ from, to }) => EditorSelection.range(from, to)))
  view.dispatch({ selection, userEvent: 'select.search.matches' })
  view.focus()
}

const editsFor = async (view: EditorView, doc: Text, within: Array<[number, number]>) => {
  const outcome = await ipc.replaceInText(queryOf(findStateOf(view.state)), doc.toString(), within)
  // Typing while the engine worked wins over its answer.
  if (!view.state.doc.eq(doc)) return null
  if (outcome.type === 'edits') return outcome.edits
  view.dispatch({
    effects: setFound.of(
      outcome.type === 'slow' ? { status: 'slow', marks: [] } : { problem: outcome.problem, marks: [] }
    )
  })
  return null
}

export const replaceCurrent = async (view: EditorView) => {
  const { state } = view
  const at = currentIndex(state)
  if (findStateOf(state).status !== 'ready' || at === -1) {
    findNext(view)
    return
  }
  const { from, to } = markAt(findStateOf(state).marks, at)
  const edits = await editsFor(view, state.doc, [[from, to]])
  if (!edits) return
  const edit = edits.find((item) => item.from === from && item.to === to)
  if (!edit) {
    findNext(view)
    return
  }
  const end = from + edit.insert.length
  const plugin = view.plugin(finder)
  view.dispatch({
    changes: edit,
    selection: EditorSelection.cursor(end),
    annotations: byFind.of(true),
    effects: setFind.of({ start: end }),
    userEvent: 'input.replace'
  })
  if (plugin) {
    plugin.schedule(0)
    plugin.after = 'show'
  }
}

export const replaceAllInFile = async (view: EditorView) => {
  const { state } = view
  const edits = await editsFor(view, state.doc, rangesOf(findStateOf(state).scope))
  if (!edits || edits.length === 0) return
  // A filter may leave some out, such as those in a file that is open for reading only.
  const transaction = view.state.update({ changes: edits, userEvent: 'input.replace.all' })
  const replaced = edits.filter(({ from, to }) => transaction.changes.touchesRange(from, to)).length
  view.dispatch(transaction)
  view.dispatch({ effects: setFound.of({ replaced }) })
}

const findTheme = EditorView.baseTheme({
  '.cm-find-match': { backgroundColor: 'color-mix(in srgb, var(--warn) 22%, transparent)', borderRadius: '2px' },
  // Opaque, because the selection of the same text is painted behind it.
  '.cm-find-current': {
    backgroundColor: 'color-mix(in srgb, var(--warn) 35%, var(--background))',
    outline: '1px solid var(--warn)',
    borderRadius: '2px'
  },
  '.cm-find-scope': { backgroundColor: 'color-mix(in srgb, var(--code-selection) 30%, transparent)' },
  '&.cm-finding .cm-selectionMatch': { backgroundColor: 'transparent', outline: 'none' },
  '.cm-find-ruler': {
    position: 'absolute',
    top: 'var(--editor-scroll-top, 0)',
    right: '6px',
    bottom: '0',
    width: '4px',
    pointerEvents: 'none',
    zIndex: '3'
  },
  '.cm-find-ruler > div': { position: 'absolute', left: '0', right: '0', height: '2px', backgroundColor: 'var(--warn)' }
})

export const findExtension = (): Extension => [
  findField,
  finder,
  showPanel.computeN([findField], (state) => [findStateOf(state).isOpen ? createPanel : null]),
  EditorView.editorAttributes.compute([findField], (state) => ({
    class: findStateOf(state).isOpen ? 'cm-finding' : ''
  })),
  Prec.high(keymap.of([{ key: 'Escape', run: closeFind }])),
  findTheme
]
