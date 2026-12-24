import { ChangeSet, EditorSelection, EditorState, Transaction } from '@codemirror/state'
import type { Extension, StateEffect, Text, TransactionSpec } from '@codemirror/state'
import { EditorView, GutterMarker, gutter, keymap } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import {
  docOfId,
  editFromExcerpt,
  excerptsGroup,
  isReadOnlyDoc,
  loadBuffer,
  onDocChange,
  onFilesMoved,
  onReopened,
  revealInFile
} from '@/features/editor/buffers'
import { editingKeys, viewExtensions } from '@/features/editor/extensions'
import { lineChanges } from '@/features/editor/merge'
import { useStatus } from '@/features/editor/status'
import { useEditor } from '@/features/editor/store'
import { displayPath } from '@/features/editor/utils'
import { baseName, movedPath } from '@/features/files/paths'
import { useSettings } from '@/features/settings/store'
import { coloring, recolor } from './coloring'
import { MAX_EXCERPTS } from './constants'
import { cutExcerpts, indexAt, received, receivedAll, renamed, viewPos, widened } from './excerpts'
import type { Edited, Reshaped } from './excerpts'
import { headingsTheme } from './headings'
import { editOf, excerptsState, initial, marksOf, placeAt, setExcerpts, setLocks, setNotes, shownIn } from './state'
import { useExcerpts } from './store'
import { createSyntax } from './syntax'
import type { Syntax } from './syntax'
import type { FileNote, FilePlaces, Lock, Unread } from './types'
import { createUndo } from './undo'
import type { Undo } from './undo'

type Shown = {
  state: EditorState
  view: EditorView | null
  scroll: StateEffect<unknown> | null
  undo: Undo
  syntax: Syntax
  lastEdit: { at: number; event: string } | null
}

const shownTabs = new Map<string, Shown>()

const stateOf = (shown: Shown) => shown.view?.state ?? shown.state

const dispatch = (shown: Shown, spec: TransactionSpec) => {
  if (shown.view) shown.view.dispatch(spec)
  else {
    const transaction = shown.state.update(spec)
    shown.state = transaction.state
    shown.scroll = shown.scroll?.map(transaction.changes) ?? null
  }
}

const reshape = (shown: Shown, { changes, excerpts }: Reshaped, spec: TransactionSpec = {}) =>
  dispatch(shown, {
    changes,
    filter: false,
    annotations: Transaction.addToHistory.of(false),
    ...spec,
    effects: [setExcerpts.of(excerpts), ...[spec.effects ?? []].flat()]
  })

const lockOf = (path: string): Lock | null => (isReadOnlyDoc(path) ? 'readOnly' : null)

const setLock = (shown: Shown, path: string, lock: Lock | null) => {
  const locks = new Map(shownIn(stateOf(shown)).locks)
  if (lock === null) locks.delete(path)
  else locks.set(path, lock)
  dispatch(shown, { effects: setLocks.of(locks) })
}

const take = (shown: Shown, path: string, after: Text, changes: ChangeSet | null) => {
  const { excerpts } = shownIn(stateOf(shown))
  const own = excerpts.docs.get(path)
  if (!own || own.eq(after)) return
  const fitting = changes ?? ChangeSet.of(lineChanges(own, after), own.length)
  shown.undo.changedOutside(path, fitting)
  shown.syntax.changed(path, fitting)
  reshape(shown, received(excerpts, path, fitting, after))
}

onDocChange((path, changes, after, before) => {
  for (const shown of shownTabs.values()) {
    const own = shownIn(stateOf(shown)).excerpts.docs.get(path)
    if (own) take(shown, path, after, own.eq(before) ? changes : null)
  }
})

const read = (path: string, tabId: string) => {
  const { editorFontSize, editorWordWrap } = useSettings.getState()
  return loadBuffer(path, excerptsGroup(tabId), editorFontSize, editorWordWrap)
}

const isLarge = (path: string) => useStatus.getState().large[path] !== undefined

// For a file whose buffer was replaced by another one. Its excerpts take no keys until they show that text.
const readAgain = async (tabId: string, path: string) => {
  const shown = shownTabs.get(tabId)
  if (!shown) return
  setLock(shown, path, 'loading')
  try {
    await read(path, tabId)
    const doc = docOfId(path)
    if (shownTabs.get(tabId) !== shown) return
    if (doc && !isLarge(path)) {
      take(shown, path, doc, null)
      setLock(shown, path, lockOf(path))
      return
    }
  } catch (error) {
    console.error('Could not read', path, error)
  }
  if (shownTabs.get(tabId) === shown) setLock(shown, path, 'gone')
}

onReopened((path) => {
  for (const [tabId, shown] of shownTabs)
    if (shownIn(stateOf(shown)).excerpts.docs.has(path)) void readAgain(tabId, path)
})

onFilesMoved((moves) => {
  for (const [tabId, shown] of shownTabs) {
    for (const path of shownIn(stateOf(shown)).excerpts.docs.keys()) {
      const target = movedPath(path, moves)
      const { excerpts } = shownIn(stateOf(shown))
      if (target === path) continue
      if (excerpts.docs.has(target)) {
        setLock(shown, path, 'gone')
        continue
      }
      shown.undo.rename(path, target)
      shown.syntax.forget(path)
      dispatch(shown, { effects: setExcerpts.of(renamed(excerpts, path, target)) })
      void readAgain(tabId, target)
    }
  }
})

const send = (tabId: string, shown: Shown, before: ReadonlyMap<string, Text>, byFile: Edited['byFile']) => {
  for (const [path, changes] of byFile) {
    const doc = before.get(path)
    shown.syntax.changed(path, changes)
    if (doc && editFromExcerpt(path, doc, changes)) continue
    const now = docOfId(path)
    if (now) take(shown, path, now, null)
    else void readAgain(tabId, path)
  }
}

const JOIN_MS = 500
const JOINED_EVENT = /^(?:input\.type|delete)(?:$|\.)/

const isSameEdit = (last: Shown['lastEdit'], event: string) =>
  last !== null &&
  JOINED_EVENT.test(event) &&
  (event === 'input.type.compose' || (event === last.event && Date.now() - last.at < JOIN_MS))

const noteEdit = (tabId: string, shown: Shown, transaction: Transaction, { byFile }: Edited) => {
  const before = shownIn(transaction.startState).excerpts.docs
  const event = transaction.annotation(Transaction.userEvent) ?? ''
  const steps = [...byFile].flatMap(([path, revert]) => {
    const doc = before.get(path)
    return doc ? [{ path, revert, apply: revert.invert(doc) }] : []
  })
  shown.undo.record(steps, isSameEdit(shown.lastEdit, event))
  shown.lastEdit = { at: Date.now(), event }
  send(tabId, shown, before, byFile)
}

const tabIdOf = (view: EditorView) => [...shownTabs].find(([, shown]) => shown.view === view)?.[0] ?? null

const takeBack = (isRedo: boolean) => (view: EditorView) => {
  const tabId = tabIdOf(view)
  const shown = tabId === null ? undefined : shownTabs.get(tabId)
  if (tabId === null || !shown) return false
  const { excerpts, locks } = shownIn(view.state)
  const isLocked = (path: string) => locks.has(path)
  const taken = isRedo ? shown.undo.redo(isLocked) : shown.undo.undo(isLocked)
  if (!taken) return false
  shown.lastEdit = null
  const { byFile, changed } = taken
  if (byFile.size > 0) {
    const next = receivedAll(excerpts, byFile)
    const cursors: Array<number> = []
    next.changes.iterChangedRanges((_fromA, _toA, _fromB, toB) => cursors.push(toB))
    reshape(shown, next, {
      userEvent: isRedo ? 'redo' : 'undo',
      scrollIntoView: true,
      ...(cursors.length > 0 && {
        selection: EditorSelection.create(cursors.map((pos) => EditorSelection.cursor(pos)))
      })
    })
    send(tabId, shown, excerpts.docs, byFile)
  }
  if (changed.length > 0) {
    const names = changed.map(baseName).join(', ')
    toast.info(t`Left alone, because the place was changed since: ${names}`)
  }
  return true
}

export const undoEdit = takeBack(false)
export const redoEdit = takeBack(true)

const undoKeys: Extension = [
  keymap.of([
    { key: 'Mod-z', run: undoEdit, preventDefault: true },
    { key: 'Mod-y', mac: 'Mod-Shift-z', run: redoEdit, preventDefault: true }
  ]),
  EditorView.domEventHandlers({
    beforeinput: (event, view) => {
      if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return false
      event.preventDefault()
      return event.inputType === 'historyRedo' ? redoEdit(view) : undoEdit(view)
    }
  })
]

export const openPlace = (view: EditorView, pos: number) => {
  const place = placeAt(view.state, pos)
  if (place) revealInFile(place.path, { line: place.line, column: place.column, length: 0 })
}

// The lines between two excerpts of a file are shown from the end of the first or from the start of the second.
export const showMore = (view: EditorView, pos: number, side: 'before' | 'here', [above, below]: [number, number]) => {
  const { excerpts } = shownIn(view.state)
  const index = indexAt(excerpts.list, pos)
  const next = widened(excerpts, side === 'before' ? index - 1 : index, above, below)
  const shown = shownTabs.get(tabIdOf(view) ?? '')
  // The cursor stays with its text, not at the new start of the excerpt.
  if (next && shown) reshape(shown, next, { selection: view.state.selection.map(next.changes, 1) })
}

class LineNumber extends GutterMarker {
  constructor(readonly number: number) {
    super()
  }

  eq(other: LineNumber) {
    return other.number === this.number
  }

  toDOM() {
    return document.createTextNode(String(this.number))
  }
}

const widest = ({ state }: EditorView) =>
  new LineNumber(
    Math.max(...[...shownIn(state).excerpts.docs.values()].map((doc) => 10 ** String(doc.lines).length - 1))
  )

const lineNumbers = gutter({
  class: 'cm-lineNumbers',
  lineMarker: (view, line) => new LineNumber(placeAt(view.state, line.from)?.line ?? 1),
  lineMarkerChange: (update) => shownIn(update.startState).excerpts !== shownIn(update.state).excerpts,
  initialSpacer: widest,
  updateSpacer: (spacer, update) => {
    const next = widest(update.view)
    return spacer.eq(next) ? spacer : next
  },
  domEventHandlers: {
    click: (view, line) => {
      openPlace(view, line.from)
      return true
    }
  }
})

const listen = (tabId: string) => {
  let file: string | null = null
  return EditorView.updateListener.of((update) => {
    const shown = shownTabs.get(tabId)
    if (!shown) return
    if (update.selectionSet && !update.docChanged) shown.undo.close()
    for (const transaction of update.transactions) {
      const edit = editOf(transaction)
      if (edit) noteEdit(tabId, shown, transaction, edit)
    }
    const { state } = update.view
    const place = placeAt(state, state.selection.main.head)
    if (!place || place.path === file || !(update.selectionSet || update.docChanged)) return
    file = place.path
    const [name, line] = [displayPath(place.path), place.line]
    // Any update takes an announcement off again, and marks of unsaved files follow this one.
    setTimeout(() => {
      if (shown.view === update.view)
        update.view.dispatch({ effects: EditorView.announce.of(t`${name}, line ${line}`) })
    })
  })
}

const extensionsOf = (tabId: string, name: string, syntax: Syntax): Extension => {
  const { editorFontSize, editorWordWrap } = useSettings.getState()
  return [
    lineNumbers,
    viewExtensions(editorFontSize, editorWordWrap, false),
    editingKeys(() => undefined, undoKeys),
    excerptsState(syntax),
    coloring(syntax),
    headingsTheme,
    EditorView.contentAttributes.of({ 'aria-label': name }),
    listen(tabId)
  ]
}

const notesFor = (paths: Iterable<string>): Record<string, FileNote> => {
  const { dirty, diskChanges } = useEditor.getState()
  return Object.fromEntries(
    [...paths].map((path) => [path, { isDirty: dirty[path] === true, disk: diskChanges[path]?.kind ?? null }])
  )
}

const refreshNotes = (shown: Shown) => {
  const { excerpts, notes } = shownIn(stateOf(shown))
  const next = notesFor(excerpts.docs.keys())
  const isSame = Object.entries(next).every(
    ([path, note]) => notes[path]?.isDirty === note.isDirty && notes[path]?.disk === note.disk
  )
  if (!isSame) dispatch(shown, { effects: setNotes.of(next) })
}

const READERS = 8

// Eight at a time, so the first of 300 files does not wait behind all of them.
const readAll = async (tabId: string, paths: ReadonlyArray<string>) => {
  const unread: Array<Unread> = []
  const waiting = [...paths]
  const work = async () => {
    for (let path = waiting.shift(); path !== undefined; path = waiting.shift()) {
      try {
        await read(path, tabId)
        if (isLarge(path)) unread.push({ path, reason: t`too large` })
      } catch (error) {
        unread.push({ path, reason: error instanceof Error ? error.message : String(error) })
      }
    }
  }
  await Promise.all(Array.from({ length: READERS }, work))
  return unread
}

const isTabOpen = (tabId: string) =>
  useEditor.getState().groups.some((group) => group.tabs.some((tab) => tab.id === tabId))

let count = 0

export const openExcerpts = async (
  name: string,
  places: ReadonlyArray<FilePlaces>,
  skipped: ReadonlyArray<Unread> = []
) => {
  const tabId = `excerpts ${++count}`
  const setInfo = useExcerpts.getState().setInfo
  const files = [...new Map(places.map((file) => [file.path, file])).values()]
  const asked = files.slice(0, MAX_EXCERPTS)
  setInfo(tabId, { isLoading: true, hidden: 0, unread: [], count: 0 })
  useEditor.getState().openTab({ kind: 'excerpts', id: tabId, name, files: asked.map(({ path }) => path) })

  const failures = await readAll(
    tabId,
    asked.map(({ path }) => path)
  )
  if (!isTabOpen(tabId)) return
  const failed = new Set(failures.map(({ path }) => path))
  const docs = new Map(
    asked.flatMap(({ path }) => {
      const doc = failed.has(path) ? null : docOfId(path)
      return doc ? [[path, doc]] : []
    })
  )
  const cut = cutExcerpts(
    docs,
    asked.map(({ path, places: lines }) => ({ path, lines })),
    MAX_EXCERPTS
  )
  const unasked = files.slice(MAX_EXCERPTS).reduce((total, file) => total + file.places.length, 0)
  const paths = [...cut.docs.keys()]
  const locks = new Map(
    paths.flatMap((path): Array<[string, Lock]> => {
      const lock = lockOf(path)
      return lock ? [[path, lock]] : []
    })
  )
  const marks = files.flatMap((file) =>
    file.places.flatMap(({ first, column, length }) => {
      const line = first <= (cut.docs.get(file.path)?.lines ?? 0) ? cut.docs.get(file.path)?.line(first) : undefined
      if (!line || column === undefined || length === undefined) return []
      const from = viewPos(cut, file.path, Math.min(line.from + column, line.to))
      const to = viewPos(cut, file.path, Math.min(line.from + column + length, line.to))
      return from === null || to === null ? [] : [{ from, to }]
    })
  )
  const docOf = (path: string) => {
    const own = shownTabs.get(tabId)
    return own && shownIn(stateOf(own)).excerpts.docs.get(path)
  }
  const syntax = createSyntax(docOf, () => shownTabs.get(tabId)?.view?.dispatch({ effects: recolor.of(null) }))
  const state = EditorState.create({
    doc: cut.text,
    selection: { anchor: marks[0]?.from ?? 0 },
    extensions: [initial({ docs: cut.docs, list: cut.list }, locks), marksOf(marks), extensionsOf(tabId, name, syntax)]
  })
  const shown: Shown = { state, view: null, scroll: null, undo: createUndo(), syntax, lastEdit: null }
  if (paths.length > 0) shownTabs.set(tabId, shown)
  refreshNotes(shown)
  useEditor.getState().setExcerptFiles(tabId, paths)
  setInfo(tabId, {
    isLoading: false,
    hidden: cut.hidden + unasked,
    unread: [...skipped, ...failures],
    count: cut.list.length
  })
}

export const attachExcerpts = (tabId: string, view: EditorView) => {
  const shown = shownTabs.get(tabId)
  if (!shown) return false
  view.setState(shown.state)
  shown.view = view
  if (shown.scroll) view.dispatch({ effects: shown.scroll })
  return true
}

export const detachExcerpts = (tabId: string, view: EditorView) => {
  const shown = shownTabs.get(tabId)
  if (!shown || shown.view !== view) return
  shown.state = view.state
  shown.scroll = view.scrollSnapshot()
  shown.view = null
}

export const fileAtCursor = (tabId: string) => {
  const shown = shownTabs.get(tabId)
  const place = shown && placeAt(stateOf(shown), stateOf(shown).selection.main.head)
  return place ? { id: place.path, path: place.path } : null
}

export const isComposingIn = (path: string) =>
  [...shownTabs.values()].some(({ view }) => view?.composing && shownIn(view.state).excerpts.docs.has(path))

let isNoting = false

// A save of many files changes the marks of each on its own.
const noteSoon = () => {
  if (isNoting) return
  isNoting = true
  queueMicrotask(() => {
    isNoting = false
    for (const shown of shownTabs.values()) refreshNotes(shown)
  })
}

useEditor.subscribe((state, previous) => {
  if (state.groups !== previous.groups) {
    const open = new Set(state.groups.flatMap((group) => group.tabs.map((tab) => tab.id)))
    for (const tabId of Object.keys(useExcerpts.getState().byTab)) {
      if (open.has(tabId)) continue
      shownTabs.delete(tabId)
      useExcerpts.getState().setInfo(tabId, null)
    }
  }
  if (state.dirty !== previous.dirty || state.diskChanges !== previous.diskChanges) noteSoon()
})
