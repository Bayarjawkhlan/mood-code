import { foldEffect, foldedRanges, syntaxTree } from '@codemirror/language'
import { unifiedMergeView } from '@codemirror/merge'
import { Annotation, ChangeSet, Compartment, EditorSelection, EditorState, Text, Transaction } from '@codemirror/state'
import type { ChangeSpec, Extension } from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'
import type { ViewUpdate } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { suggestionFeatures } from '@/features/code-suggestions/extension'
import { isRemotePath } from '@/features/environments/mirror'
import { readFileAt, writeFileAt } from '@/features/environments/utils'
import { baseName, joinPath, movedPath } from '@/features/files/paths'
import { PLAIN_FORMAT, textOf } from '@/features/files/text'
import { formatDocument } from '@/features/formatter/utils'
import { gitInFile } from '@/features/git-editor/extensions'
import { completionFeatures } from '@/features/language-server/completion-extension'
import { languageFeatures } from '@/features/language-server/extensions'
import type { LspRange } from '@/features/language-server/types'
import {
  changeDocument,
  closeDocument,
  isLanguagePath,
  openDocument,
  saveDocument
} from '@/features/language-server/utils'
import { stickyScroll } from '@/features/navigation/sticky-scroll'
import { showCode } from '@/features/previews/view-mode'
import { useSettings } from '@/features/settings/store'
import { projectRootOf } from '@/features/workspace/project-root'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import type { ExpectedFile, FileRead, GitFileVersions, MovedPath, TextFormat } from '@/lib/ipc'
import { authorOf } from './authors'
import { bookmarks, settleBookmarks } from './bookmarks'
import { comfortFeatures } from './comfort'
import { LARGE_TEXT, LONG_LINE } from './constants'
import {
  diffTheme,
  editingKeys,
  indentCompartment,
  indentExtension,
  readOnlyExtensions,
  viewExtensions
} from './extensions'
import { convertIndent, detectIndent, isSameIndent, parseIndent, resolveIndent } from './indentation'
import type { FileIndent, Indent } from './indentation'
import { lineChanges, mergeChanges } from './merge'
import { isRulesFile, readRules, rulesOf, tidyRulesOf } from './rules'
import { runSaveSteps } from './save-steps'
import { useStatus } from './status'
import { useEditor } from './store'
import { documentsIn, openDocuments as documentsOf, movedId } from './tabs'
import { tidyChanges } from './tidy'
import type { DiffSide, DiffVersus, DiskChange, DocumentTab, EditorReveal } from './types'

// What a document knows about its file. `saved` is the text the edits started from, null when that is not known;
// `version` is null while there is no file on disk; `theirs` is the text on disk while a disk change waits for an answer.
type OnDisk = {
  path: string
  saved: Text | null
  savedFormat: TextFormat
  format: TextFormat
  version: string | null
  theirs: { doc: Text; format: TextFormat; version: string } | null
  hasChosenLineEnding?: boolean
  saving: Promise<void> | null
}

// One slot per editor group showing the file: its own state keeps that group's selection and undo history. `view` is
// set while the group's view shows the slot; `state` is stale until the view lets go of it.
type Slot = { state: EditorState; view: EditorView | null; scroll: Scroll | null }

// The line at the top edge and how far it is scrolled past it, which survives a change of width or font.
type Scroll = { pos: number; offset: number }

export type Position = {
  ranges: Array<[anchor: number, head: number]>
  folds: Array<[from: number, to: number]>
  scroll: Scroll | null
}

type Buffer = OnDisk & { slots: Map<string, Slot>; isReadOnly: boolean }

// `modified` is null when the file was deleted from the work tree; such a diff is read-only. Every view of the diff
// rebuilds from the buffer when `revision` moves, so copies in both groups never hold different text.
type DiffBuffer = OnDisk & {
  original: string | null
  modified: Text | null
  revision: number
  // Both sides are from the past, so there is nothing to edit or save.
  isReadOnly: boolean
}

// Unsaved text without its editor: of a file that moved, or from before a restart. Its buffer opens with it.
export type Draft = Pick<OnDisk, 'saved' | 'savedFormat' | 'format' | 'version'> & { doc: Text }

const buffers = new Map<string, Buffer>()

const diffBuffers = new Map<string, DiffBuffer>()

const drafts = new Map<string, Draft>()

// Cursors, folds and scroll from before a restart, taken when the file opens in that group.
const positions = new Map<string, Position>()

const left = new Map<string, Position>()

const MAX_LEFT = 200

const rememberLeft = (docId: string, groupId: string) => {
  const position = positionOf(groupId, docId)
  if (!position) return
  left.delete(docId)
  left.set(docId, position)
  const oldest = left.keys().next().value
  if (left.size > MAX_LEFT && oldest !== undefined) left.delete(oldest)
}

// The editors Peek opens under a line are groups of their own, with the file each shows. The store never lists them.
const peeks = new Map<string, { docId: string; onGone: () => void }>()

const PEEK = 'peek-'

const peekGroup = (id: number) => `${PEEK}${id}`

const EXCERPTS = 'excerpts-'

export const excerptsGroup = (tabId: string) => `${EXCERPTS}${tabId}`

const isHidden = (groupId: string) => groupId.startsWith(PEEK) || groupId.startsWith(EXCERPTS)

const holders = () =>
  useEditor.getState().groups.flatMap(({ id, tabs }) =>
    tabs.flatMap((tab) => {
      const groupId = tab.kind === 'excerpts' ? excerptsGroup(tab.id) : id
      return documentsIn(tab).map((document) => ({ groupId, tab: document }))
    })
  )

const positionKey = (groupId: string, docId: string) => `${groupId} ${docId}`

type EditListener = (docId: string, isUnsaved: boolean) => void

const editListeners = new Set<EditListener>()

const moveListeners = new Set<() => void>()

export const onEdit = (listener: EditListener) => void editListeners.add(listener)

export const onMove = (listener: () => void) => void moveListeners.add(listener)

type RenameListener = (from: string, to: string) => void

const renameListeners = new Set<RenameListener>()

export const onRename = (listener: RenameListener) => void renameListeners.add(listener)

type ChangeListener = (docId: string, changes: ChangeSet, after: Text, before: Text) => void

const changeListeners = new Set<ChangeListener>()

// Once per change of a file, however many views show it.
export const onDocChange = (listener: ChangeListener) => {
  changeListeners.add(listener)
  return () => {
    changeListeners.delete(listener)
  }
}

const docChanged = (docId: string, changes: ChangeSet, after: Text, before: Text) => {
  changeDocument(docId, changes, after)
  for (const listener of changeListeners) listener(docId, changes, after, before)
}

const parseListeners = new Set<(docId: string) => void>()

export const onParsed = (listener: (docId: string) => void) => void parseListeners.add(listener)

export type CursorPlace = { path: string; line: number; column: number }

const cursorListeners = new Set<(place: CursorPlace) => void>()

export const onCursor = (listener: (place: CursorPlace) => void) => void cursorListeners.add(listener)

type MoveFilesListener = (moves: ReadonlyArray<MovedPath>) => void

const moveFilesListeners = new Set<MoveFilesListener>()

export const onFilesMoved = (listener: MoveFilesListener) => void moveFilesListeners.add(listener)

// Every editable view showing a document, so format, save and the document's other copies reach it.
const liveViews = new Map<string, Set<EditorView>>()

let pendingReveal: (EditorReveal & { path: string }) | null = null

// Marks a change forwarded from another copy of the document, so it is not forwarded back.
const synced = Annotation.define<boolean>()

const forwarded = (changes: ChangeSet) => ({
  changes,
  annotations: [synced.of(true), Transaction.addToHistory.of(false)]
})

const isForwarded = (update: ViewUpdate) => update.transactions.some((transaction) => transaction.annotation(synced))

const docText = (text: string) => Text.of(text.split('\n'))

const isSameFormat = (a: TextFormat, b: TextFormat) => a.encoding === b.encoding && a.lineEnding === b.lineEnding

// `Text.eq` skips the subtrees an edit left shared, so this stays cheap on every keystroke.
const isUnsaved = (doc: Text | null, file: OnDisk) =>
  doc !== null && (file.saved === null || !doc.eq(file.saved) || !isSameFormat(file.format, file.savedFormat))

const stateOf = (slot: Slot) => slot.view?.state ?? slot.state

// The state in front, whose grammar has read the most of the text.
export const stateOfDoc = (docId: string) => {
  const slots = [...(buffers.get(docId)?.slots.values() ?? [])]
  const slot = slots.find(({ view }) => view) ?? slots[0]
  return slot ? stateOf(slot) : null
}

const docOf = (buffer: Buffer) => {
  const slot = buffer.slots.values().next().value
  return slot ? stateOf(slot).doc : null
}

const isLarge = (docId: string) => useStatus.getState().large[docId] !== undefined

const openDocuments = () => [...buffers].flatMap(([docId, buffer]) => (isLarge(docId) ? [] : (docOf(buffer) ?? [])))

const applyToSlot = (slot: Slot, changes: ChangeSet) => {
  if (slot.view) slot.view.dispatch(forwarded(changes))
  else slot.state = slot.state.update(forwarded(changes)).state
}

export const docIdOf = (view: EditorView) => [...liveViews].find(([, views]) => views.has(view))?.[0] ?? null

const firstLiveView = (docId: string) => liveViews.get(docId)?.values().next().value ?? null

const fileOf = (docId: string): Buffer | DiffBuffer | undefined => buffers.get(docId) ?? diffBuffers.get(docId)

const currentDoc = (docId: string) => {
  const buffer = buffers.get(docId)
  return buffer ? docOf(buffer) : (diffBuffers.get(docId)?.modified ?? null)
}

const refreshDirty = (docId: string) => {
  const file = fileOf(docId)
  if (!file) return
  const isDirty = isUnsaved(currentDoc(docId), file)
  useEditor.getState().setDirty(docId, isDirty)
  useStatus.getState().setFormat(docId, file.format)
  for (const listener of editListeners) listener(docId, isDirty)
}

const diskChangeOf = (docId: string): DiskChange | undefined => useEditor.getState().diskChanges[docId]

const applyReveal = (view: EditorView, { line, column, length }: EditorReveal) => {
  const { doc } = view.state
  const target = doc.line(Math.min(Math.max(line, 1), doc.lines))
  const from = Math.min(target.from + column, target.to)
  const to = Math.min(from + length, doc.length)
  view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) })
  view.focus()
}

const scrollOf = (view: EditorView): Scroll => {
  const top = view.scrollDOM.scrollTop - view.documentPadding.top
  const block = view.lineBlockAtHeight(Math.max(top, 0))
  // Measured from the glyphs like `scrollIntoView`, which would otherwise move the text a pixel on every return.
  const glyphs = view.coordsAtPos(block.from)
  const offset = glyphs ? view.scrollDOM.getBoundingClientRect().top - glyphs.top : top - block.top
  return { pos: block.from, offset }
}

const noteCursor = (docId: string, view: EditorView) => {
  const [groupId] = [...(buffers.get(docId)?.slots ?? [])].find(([, slot]) => slot.view === view) ?? []
  if (groupId === undefined) return
  const { doc, selection } = view.state
  const line = doc.lineAt(selection.main.head)
  useStatus.getState().setCursor(groupId, {
    line: line.number,
    column: selection.main.head - line.from + 1,
    selected: selection.ranges.reduce((total, range) => total + range.to - range.from, 0),
    count: selection.ranges.length
  })
  // The cursor is about to go elsewhere in the file, so this is no place anyone went to.
  if (pendingReveal?.path === docId || groupId !== useEditor.getState().focusedGroupId) return
  const place = { path: docId, line: line.number, column: selection.main.head - line.from }
  for (const listener of cursorListeners) listener(place)
}

const trackMoves = (docId: string) =>
  EditorView.updateListener.of((update) => {
    if (syntaxTree(update.startState) !== syntaxTree(update.state))
      for (const listener of parseListeners) listener(docId)
    if (update.selectionSet || update.docChanged) noteCursor(docId, update.view)
    if (update.selectionSet || update.docChanged || update.viewportChanged || update.geometryChanged) {
      for (const listener of moveListeners) listener()
    }
  })

const trackView = (docId: string) =>
  ViewPlugin.define((view) => {
    liveViews.set(docId, (liveViews.get(docId) ?? new Set()).add(view))
    if (pendingReveal?.path === docId) {
      const reveal = pendingReveal
      pendingReveal = null
      // A plugin may not dispatch while the view is being set up.
      requestAnimationFrame(() => applyReveal(view, reveal))
    }
    return {
      destroy: () => {
        const views = liveViews.get(docId)
        views?.delete(view)
        if (views?.size === 0) liveViews.delete(docId)
      }
    }
  })

// A change from outside the views (format, reload) goes into one live view, whose listener forwards it to the others.
const changeDoc = (docId: string, changes: ChangeSpec, isUndoable: boolean) => {
  const annotations = isUndoable ? [] : [Transaction.addToHistory.of(false)]
  const buffer = buffers.get(docId)
  const diffBuffer = diffBuffers.get(docId)
  const live = buffer ? [...buffer.slots.values()].find((slot) => slot.view)?.view : firstLiveView(docId)
  if (live) {
    live.dispatch({ changes, annotations })
  } else if (buffer) {
    const before = docOf(buffer)
    let applied: ChangeSet | null = null
    for (const slot of buffer.slots.values()) {
      const transaction = slot.state.update({ changes, annotations })
      slot.state = transaction.state
      applied ??= transaction.changes
    }
    const doc = docOf(buffer)
    if (applied && doc && before) docChanged(docId, applied, doc, before)
  } else if (diffBuffer?.modified) {
    diffBuffer.modified = EditorState.create({ doc: diffBuffer.modified }).update({ changes }).state.doc
  }
  refreshDirty(docId)
}

// The text on screen, whether a file or a diff shows it. Null when it is not open, or its file is gone.
export const docOfId = currentDoc

export const isReadOnlyDoc = (docId: string) =>
  (buffers.get(docId) ?? diffBuffers.get(docId))?.isReadOnly === true || isReadOnlyPath(docId)

// One step in the undo history, wherever the document shows.
export const editDoc = (docId: string, changes: ChangeSpec) => changeDoc(docId, changes, true)

export type UnsavedText = { tabId: string; path: string; text: string }

// A file edited both in its tab and in its diff counts by its tab.
export const unsavedTexts = (): Array<UnsavedText> => {
  const { dirty, groups } = useEditor.getState()
  const tabs = documentsOf(groups).filter((tab) => dirty[tab.id])
  const texts = new Map<string, UnsavedText>()
  for (const { id, path } of [
    ...tabs.filter(({ kind }) => kind === 'diff'),
    ...tabs.filter(({ kind }) => kind === 'file')
  ]) {
    const doc = draftOf(id)?.doc
    if (doc) texts.set(path, { tabId: id, path, text: doc.toString() })
  }
  return [...texts.values()]
}

// False when the text is no longer the one the edits were made for. One undo step per file.
export const editUnsavedText = ({ tabId, text }: UnsavedText, changes: ChangeSpec) => {
  const draft = draftOf(tabId)
  if (draft?.doc.eq(docText(text)) !== true) return false
  if (fileOf(tabId)) changeDoc(tabId, changes, true)
  else drafts.set(tabId, { ...draft, doc: ChangeSet.of(changes, draft.doc.length).apply(draft.doc) })
  return true
}

// For an answer that was made for `before`: false when the text is another by now, or may not be changed. One undo step.
export const editUnchangedDoc = (docId: string, before: Text, changes: ChangeSpec) => {
  if (currentDoc(docId)?.eq(before) !== true || stateOfDoc(docId)?.readOnly) return false
  changeDoc(docId, changes, true)
  return true
}

export const editFromExcerpt = (docId: string, before: Text, changes: ChangeSet) => {
  const buffer = buffers.get(docId)
  if (!buffer || docOf(buffer)?.eq(before) !== true || stateOfDoc(docId)?.readOnly) return false
  const hasView = [...buffer.slots.values()].some((slot) => slot.view)
  if (!isLarge(docId)) openDocument(docId, before)
  changeDoc(docId, changes, false)
  const doc = docOf(buffer)
  if (hasView || !doc) return true
  settleIfDecided(docId, buffer, doc)
  textChanged(docId)
  return true
}

const textListeners = new Set<(path: string) => void>()

export const onTextChanged = (listener: (path: string) => void) => {
  textListeners.add(listener)
  return () => {
    textListeners.delete(listener)
  }
}

const textChanged = (path: string) => {
  for (const listener of textListeners) listener(path)
}

const DEFAULT_INDENT: Indent = { style: 'space', size: 2 }

const indentOf = (docId: string, path: string, doc: Text) =>
  resolveIndent(
    parseIndent(useEditor.getState().indents[docId]),
    rulesOf(path),
    detectIndent(doc.iterLines()),
    parseIndent(useSettings.getState().editorIndent) ?? DEFAULT_INDENT
  )

const refreshIndent = (docId: string) => {
  const file = fileOf(docId)
  const doc = currentDoc(docId)
  if (!file || !doc) return
  const next = indentOf(docId, file.path, doc)
  const before = useStatus.getState().indents[docId]
  if (before && isSameIndent(before, next)) return
  useStatus.getState().setIndent(docId, next)
  showIndent(docId, next)
}

const showIndent = (docId: string, indent: FileIndent) => {
  const effects = indentCompartment.reconfigure(indentExtension(indent))
  for (const slot of buffers.get(docId)?.slots.values() ?? [])
    if (!slot.view) slot.state = slot.state.update({ effects }).state
  for (const view of liveViews.get(docId) ?? []) view.dispatch({ effects })
}

export const chooseIndent = (docId: string, id: string | null) => {
  useEditor.getState().setIndent(docId, id)
  refreshIndent(docId)
}

export const convertToIndent = (docId: string) => {
  const doc = currentDoc(docId)
  const indent = useStatus.getState().indents[docId]
  if (doc && indent) changeDoc(docId, convertIndent(doc, indent), true)
}

useSettings.subscribe((state, previous) => {
  const docIds = [...buffers.keys(), ...diffBuffers.keys()]
  if (state.editorIndent !== previous.editorIndent) docIds.forEach(refreshIndent)
  if (state.editorRulers === previous.editorRulers) return
  for (const docId of docIds) {
    const indent = useStatus.getState().indents[docId]
    if (indent) showIndent(docId, indent)
  }
})

const rereadRules = async () => {
  for (const [docId, { path }] of [...buffers, ...diffBuffers]) {
    await readRules(path)
    refreshIndent(docId)
  }
}

export const formatTab = async (tabId: string, { isAsked = false } = {}) => {
  const file = fileOf(tabId)
  if (!file) return
  const { path } = file
  const tab = documentsOf(useEditor.getState().groups).find((item) => item.id === tabId)
  const root = tab?.kind === 'diff' ? tab.root : projectRootOf(path)
  const before = currentDoc(tabId)
  if (isRemotePath(path) || before === null) return
  if (file.isReadOnly) {
    const name = baseName(path)
    if (isAsked) toast.info(t`${name} is read only`)
    return
  }
  const formatted = await formatDocument(root, path, before.toString(), isAsked)
  // Typing during a slow formatter wins over its output.
  if (formatted === null || currentDoc(tabId)?.eq(before) !== true) return
  changeDoc(tabId, lineChanges(before, docText(formatted.replace(/\r\n?/g, '\n'))), true)
}

const REAPPEARS_MS = 400

const setDiskChange = (docId: string, kind: DiskChange['kind'], canMerge: boolean) => {
  const file = fileOf(docId)
  if (!file) return
  const before = diskChangeOf(docId)
  useEditor.getState().setDiskChange(docId, {
    kind,
    author: authorOf(useWorkspace.getState().threads, file.path, Date.now()) ?? before?.author ?? null,
    canMerge,
    isComparing: before?.isComparing === true && kind === 'changed',
    saves: before?.saves ?? 0
  })
}

const settleDiskChange = (docId: string) => {
  const file = fileOf(docId)
  if (file) file.theirs = null
  if (!diskChangeOf(docId)) return
  if (diskChangeOf(docId)?.isComparing) stopComparing(docId)
  useEditor.getState().setDiskChange(docId, null)
}

const adopt = (file: OnDisk, theirs: NonNullable<OnDisk['theirs']>) => {
  const isOwnFormat = !isSameFormat(file.format, file.savedFormat)
  file.saved = theirs.doc
  file.savedFormat = theirs.format
  file.version = theirs.version
  if (!isOwnFormat) file.format = theirs.format
}

const compareWithDisk = (docId: string, read: FileRead) => {
  const file = fileOf(docId)
  const mine = currentDoc(docId)
  if (!file || mine === null) return
  if (read.type === 'missing') {
    file.version = null
    file.theirs = null
    if (diskChangeOf(docId)?.isComparing) stopComparing(docId)
    setDiskChange(docId, 'gone', false)
    return
  }
  const isSameKind = read.type === 'text' || (read.type === 'start' && buffers.get(docId)?.isReadOnly)
  if (!isSameKind) {
    const isTooLarge = read.type === 'start' || read.type === 'tooLarge'
    if (isUnsaved(mine, file)) setDiskChange(docId, isTooLarge ? 'tooLarge' : 'unreadable', false)
    return
  }
  if (read.version === file.version) {
    settleDiskChange(docId)
    return
  }
  const theirs = { doc: docText(read.text), format: read.format, version: read.version }
  const isNewText = file.saved === null || !file.saved.eq(theirs.doc)
  if (!isUnsaved(mine, file)) {
    adopt(file, theirs)
    // Only the lines that differ are replaced, so selections and scroll stay; a reload is not an edit to undo.
    if (isNewText) {
      untidy.delete(docId)
      changeDoc(docId, lineChanges(mine, theirs.doc), false)
      refreshIndent(docId)
    }
    settleDiskChange(docId)
  } else if (!isNewText || mine.eq(theirs.doc)) {
    adopt(file, theirs)
    settleDiskChange(docId)
  } else {
    const isNewer = file.theirs?.version !== theirs.version
    if (isNewer) file.theirs = theirs
    setDiskChange(docId, 'changed', canMerge(file, mine))
    if (isNewer && diskChangeOf(docId)?.isComparing) showComparison(docId)
  }
  refreshDirty(docId)
}

const readDisk = (docId: string, path: string) => {
  const encoding = useEditor.getState().encodings[docId]
  return encoding === undefined ? readFileAt(path) : ipc.readFileAs(path, encoding)
}

// Text over the limit, or the first part of a file past the one for opening it whole.
const isLargeText = (doc: Text) => {
  if (doc.length > LARGE_TEXT) return true
  for (const line of doc.iterLines()) if (line.length > LONG_LINE) return true
  return false
}

const cutFromOf = (read: FileRead | null) => (read?.type === 'start' ? read.size : null)

const syncing = new Map<string, { isStale: boolean }>()

// An agent writes a file many times in a turn, so reads never pile up: a change during one is read once after it.
export const syncWithDisk = async (docId: string) => {
  const running = syncing.get(docId)
  if (running) {
    running.isStale = true
    return
  }
  const run = { isStale: false }
  syncing.set(docId, run)
  try {
    do {
      run.isStale = false
      const file = fileOf(docId)
      if (!file) return
      await file.saving
      const { version } = file
      let read = await readDisk(docId, file.path)
      // Many tools replace a file by deleting it first.
      if (read.type === 'missing' && diskChangeOf(docId)?.kind !== 'gone') {
        await new Promise((resolve) => setTimeout(resolve, REAPPEARS_MS))
        read = await readDisk(docId, file.path)
      }
      // A save that ended meanwhile makes this an old text.
      const isCurrent = file.saving === null && file.version === version
      if (fileOf(docId) === file && isCurrent) compareWithDisk(docId, read)
      else run.isStale = fileOf(docId) !== undefined
    } while (run.isStale)
  } catch (error) {
    console.error('Could not compare with the disk', error)
  } finally {
    syncing.delete(docId)
  }
}

export const syncPaths = (paths: ReadonlyArray<string>) => {
  if (paths.some(isRulesFile)) void rereadRules()
  const changed = new Set(paths)
  for (const path of buffers.keys()) if (changed.has(path)) void syncWithDisk(path)
  // A clean diff follows git's status instead, which also reloads its old side.
  for (const [id, { path }] of diffBuffers) {
    if (changed.has(path) && useEditor.getState().dirty[id]) void syncWithDisk(id)
  }
}

// Another window may have saved a file this one shows, from a folder this window does not watch.
export const syncOpenBuffers = () => syncPaths([...buffers.values(), ...diffBuffers.values()].map((file) => file.path))

const expectedOf = ({ version }: OnDisk): ExpectedFile =>
  version === null ? { type: 'missing' } : { type: 'version', version }

const askBeforeSaving = (docId: string) => {
  const change = diskChangeOf(docId)
  if (change) useEditor.getState().setDiskChange(docId, { ...change, saves: change.saves + 1 })
}

const isWaitingForAnswer = (docId: string) => {
  const kind = diskChangeOf(docId)?.kind
  return kind !== undefined && kind !== 'gone'
}

// Asked for with the keyboard or a menu, written because the file was left, or while the user types on.
type SaveMode = 'asked' | 'left' | 'typing'

// Saved while the user typed, so without what else a save does. It follows once the user leaves the file.
const untidy = new Set<string>()

const cleanUp = async (docId: string, file: OnDisk) => {
  if (!isLarge(docId)) await runSaveSteps(docId)
  if (useSettings.getState().formatOnSave && !isLarge(docId)) await formatTab(docId)
  const doc = currentDoc(docId)
  const changes = doc ? tidyChanges(doc, tidyRulesOf(file.path)) : []
  if (changes.length > 0) changeDoc(docId, changes, true)
  const lineEnding = rulesOf(file.path)?.lineEnding
  if (lineEnding && !file.hasChosenLineEnding) file.format = { ...file.format, lineEnding }
}

// An open diff keeps its buffer under another name when its file moves.
const idNow = (docId: string, file: OnDisk) =>
  fileOf(docId) === file ? docId : ([...diffBuffers].find(([, buffer]) => buffer === file)?.[0] ?? docId)

const saveNow = async (openedAs: string, file: OnDisk, mode: SaveMode) => {
  let docId = openedAs
  // Before formatting, so a save that has to ask first leaves the text as it was typed.
  if (!isRemotePath(file.path)) {
    const read = await readFileAt(file.path)
    docId = idNow(docId, file)
    compareWithDisk(docId, read)
  }
  for (let tries = 0; tries < 2; tries++) {
    if (mode === 'asked' ? isWaitingForAnswer(docId) : diskChangeOf(docId)) {
      if (mode === 'asked') askBeforeSaving(docId)
      return
    }
    if (mode !== 'typing' && tries === 0) await cleanUp(docId, file)
    docId = idNow(docId, file)
    if (mode === 'left' && !isUnsaved(currentDoc(docId), file)) {
      untidy.delete(docId)
      return
    }
    const written = currentDoc(docId)
    if (written === null) return
    const { format } = file
    const outcome = await writeFileAt(file.path, written.toString(), format, expectedOf(file))
    docId = idNow(docId, file)
    if (outcome.type === 'written') {
      Object.assign(file, { saved: written, savedFormat: format, version: outcome.version })
      if (mode === 'typing') untidy.add(docId)
      else untidy.delete(docId)
      settleDiskChange(docId)
      if (buffers.has(docId)) saveDocument(docId)
      // Typing during the write is not on disk, so it stays unsaved.
      refreshDirty(docId)
      return
    }
    const read = await readFileAt(file.path)
    docId = idNow(docId, file)
    compareWithDisk(docId, read)
  }
  if (mode === 'asked') askBeforeSaving(docId)
}

export const saveDoc = async (docId: string, mode: SaveMode = 'asked') => {
  const file = fileOf(docId)
  if (!file) return
  if (mode !== 'asked' && !useEditor.getState().dirty[docId] && !untidy.has(docId)) return
  if (fileOf(docId)?.isReadOnly) {
    toast.info(t`This file is open for reading only.`)
    return
  }
  while (file.saving) await file.saving
  const run = saveNow(docId, file, mode).catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error)
    const name = baseName(file.path)
    // One notice, however often auto save tries again.
    toast.error(t`Could not save ${name}: ${reason}`, { id: `save ${docId}` })
  })
  file.saving = run
  await run
  if (file.saving === run) file.saving = null
}

// A Peek's editor lies inside another one, so the closest is the one with the focus.
export const focusedDoc = () => {
  const host = document.activeElement?.closest<HTMLElement>('.cm-editor')
  const view = host ? EditorView.findFromDOM(host) : null
  return view ? docIdOf(view) : null
}

export const isComposing = (docId: string) => [...(liveViews.get(docId) ?? [])].some((view) => view.composing)

export const saveTab = (tab: Pick<DocumentTab, 'id'>) => saveDoc(tab.id)

export const focusDoc = (docId: string) => {
  const group = useEditor.getState().focusedGroupId
  const view = buffers.get(docId)?.slots.get(group)?.view ?? firstLiveView(docId)
  view?.focus()
}

const answer = (docId: string, change: (file: OnDisk) => void) => {
  const file = fileOf(docId)
  if (!file) return
  const isSaving = (diskChangeOf(docId)?.saves ?? 0) > 0
  change(file)
  settleDiskChange(docId)
  refreshDirty(docId)
  focusDoc(docId)
  if (isSaving) void saveDoc(docId)
}

export const keepMine = (docId: string) =>
  answer(docId, (file) => {
    if (!file.theirs) return
    const { format } = file
    adopt(file, file.theirs)
    file.format = format
  })

export const takeTheirs = (docId: string) =>
  answer(docId, (file) => {
    const { theirs } = file
    const mine = currentDoc(docId)
    if (!theirs || mine === null) return
    untidy.delete(docId)
    adopt(file, theirs)
    file.format = theirs.format
    changeDoc(docId, lineChanges(mine, theirs.doc), true)
  })

const canMerge = ({ saved, theirs }: OnDisk, mine: Text) =>
  saved !== null && theirs !== null && mergeChanges(saved, mine, theirs.doc) !== null

export const mergeBoth = (docId: string) => {
  const file = fileOf(docId)
  const mine = currentDoc(docId)
  if (!file?.saved || !file.theirs || mine === null) return
  const { theirs } = file
  const changes = mergeChanges(file.saved, mine, theirs.doc)
  if (!changes) {
    setDiskChange(docId, 'changed', false)
    return
  }
  answer(docId, () => {
    adopt(file, theirs)
    changeDoc(docId, changes, true)
  })
}

// What is on disk is no text any more, or gone, so the file is written whatever is there.
export const saveAnyway = async (docId: string) => {
  const file = fileOf(docId)
  const doc = currentDoc(docId)
  if (!file || doc === null) return
  settleDiskChange(docId)
  focusDoc(docId)
  try {
    const outcome = await writeFileAt(file.path, doc.toString(), file.format, { type: 'any' })
    if (outcome.type !== 'written') return
    Object.assign(file, { saved: doc, savedFormat: file.format, version: outcome.version })
    refreshDirty(docId)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    const name = baseName(file.path)
    toast.error(t`Could not save ${name}: ${reason}`)
  }
}

const comparison = new Compartment()

const chunkButton = (type: 'reject' | 'accept', action: (event: MouseEvent) => void) => {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = type === 'accept' ? t`Keep mine` : t`Take theirs`
  button.className = 'cm-chunk-choice'
  button.addEventListener('mousedown', action)
  return button
}

const comparisonWith = (docId: string): Extension => {
  const theirs = fileOf(docId)?.theirs
  if (!theirs || diskChangeOf(docId)?.isComparing !== true) return []
  return [unifiedMergeView({ original: theirs.doc, mergeControls: chunkButton }), diffTheme]
}

const showComparison = (docId: string) => {
  const effects = comparison.reconfigure(comparisonWith(docId))
  for (const slot of buffers.get(docId)?.slots.values() ?? []) {
    if (slot.view) slot.view.dispatch({ effects })
    else slot.state = slot.state.update({ effects }).state
  }
  if (diffBuffers.has(docId)) rebuildDiff(docId)
}

const setComparing = (docId: string, isComparing: boolean) => {
  const change = diskChangeOf(docId)
  if (!change || change.isComparing === isComparing) return
  useEditor.getState().setDiskChange(docId, { ...change, isComparing })
  showComparison(docId)
}

const stopComparing = (docId: string) => setComparing(docId, false)

export const toggleComparing = (docId: string) => {
  const mine = currentDoc(docId)
  const file = fileOf(docId)
  const theirs = file?.theirs
  const isComparing = diskChangeOf(docId)?.isComparing !== true
  if (file) showCode(file.path)
  setComparing(docId, isComparing)
  const view = buffers.get(docId)?.slots.get(useEditor.getState().focusedGroupId)?.view
  const first = isComparing && mine && theirs ? lineChanges(mine, theirs.doc)[0] : undefined
  if (view && first) view.dispatch({ effects: EditorView.scrollIntoView(first.from, { y: 'center' }) })
  focusDoc(docId)
}

const revealRange = (path: string, { start, end }: LspRange) =>
  revealInFile(
    path,
    {
      line: start.line + 1,
      column: start.character,
      length: end.line === start.line ? Math.max(end.character - start.character, 0) : 0
    },
    { isPreview: true }
  )

// A library's own files (node_modules, TypeScript's lib.*.d.ts) open from Go to Definition for reading only.
const isReadOnlyPath = (path: string) =>
  path.includes('/node_modules/') || (path.endsWith('.d.ts') && projectRootOf(path) === null)

const MERGE_CHECK_MS = 300

const mergeChecks = new Map<string, ReturnType<typeof setTimeout>>()

// Whether both sides still fit together changes as the user types on.
const checkMergeSoon = (docId: string) => {
  clearTimeout(mergeChecks.get(docId))
  const check = () => {
    mergeChecks.delete(docId)
    const file = fileOf(docId)
    const mine = currentDoc(docId)
    if (file?.theirs && mine) setDiskChange(docId, 'changed', canMerge(file, mine))
  }
  mergeChecks.set(docId, setTimeout(check, MERGE_CHECK_MS))
}

// Undoing every edit, or taking all of theirs piece by piece, leaves nothing to choose between.
const settleIfDecided = (docId: string, file: OnDisk, doc: Text) => {
  if (!file.theirs) return
  if (doc.eq(file.theirs.doc)) {
    adopt(file, file.theirs)
    // The update that got here is still running, and a view takes no other meanwhile.
    queueMicrotask(() => settleDiskChange(docId))
  } else if (!isUnsaved(doc, file)) {
    void syncWithDisk(docId)
  } else {
    checkMergeSoon(docId)
  }
}

const baseExtensions = (path: string, isReadOnly: boolean, fontSize: number, wrap: boolean): Extension => [
  viewExtensions(fontSize, wrap),
  EditorView.contentAttributes.of({ 'aria-label': baseName(path) }),
  indentCompartment.of(indentExtension(useStatus.getState().indents[path] ?? indentOf(path, path, Text.empty))),
  trackView(path),
  trackMoves(path),
  editingKeys((update) => {
    const buffer = buffers.get(path)
    if (!buffer) return
    const slots = [...buffer.slots.values()]
    const source = slots.find((slot) => slot.view === update.view)
    if (!source) return
    if (!isForwarded(update)) {
      for (const slot of slots) if (slot !== source) applyToSlot(slot, update.changes)
      docChanged(path, update.changes, update.state.doc, update.startState.doc)
    }
    // Unsaved text needs a tab to be saved, kept and asked about. A reload from disk leaves none.
    if (!isOpen(path) && isUnsaved(update.state.doc, buffer)) useEditor.getState().openBehind(path)
    settleIfDecided(path, buffer, update.state.doc)
    refreshDirty(path)
    textChanged(path)
  }),
  isLarge(path) || !isLanguagePath(path) ? [] : languageFeatures(path, revealRange),
  isLarge(path) ? [] : suggestionFeatures(path),
  isLarge(path) ? [] : completionFeatures({ path, project: projectRootOf(path) ?? path, documents: openDocuments }),
  isLarge(path) ? [] : stickyScroll(path),
  isLarge(path) ? [] : gitInFile(path),
  isLarge(path) ? [] : comfortFeatures(path),
  bookmarks(path),
  isReadOnly || isReadOnlyPath(path) ? EditorState.readOnly.of(true) : [],
  comparison.of(comparisonWith(path))
]

const isOpen = (docId: string) => holders().some(({ tab }) => tab.id === docId)

const isOpenIn = (groupId: string, docId: string) =>
  peeks.get(groupId)?.docId === docId || holders().some((held) => held.groupId === groupId && held.tab.id === docId)

// A draft of a big file comes without the text it started from; the disk still has it when nobody wrote since.
const baseOf = ({ saved, savedFormat, format, version }: Draft, read: FileRead | null) => ({
  saved: read?.type === 'text' && read.version === version ? docText(read.text) : saved,
  savedFormat,
  format,
  version
})

const newBuffer = (path: string, read: FileRead | null, draft: Draft | undefined): Buffer | null => {
  const isReadOnly = useEditor.getState().encodings[path] !== undefined || (read?.type === 'start' && !draft)
  const common = { path, theirs: null, saving: null, slots: new Map<string, Slot>(), isReadOnly }
  if (draft) return { ...common, ...baseOf(draft, read) }
  if (!read) return null
  const { text, format, version } = read.type === 'start' ? read : textOf(read)
  return { ...common, saved: docText(text), savedFormat: format, format, version }
}

// A group opening a file another group already has gets a copy of the current document, not the file on disk.
export const loadBuffer = async (path: string, groupId: string, fontSize: number, wrap: boolean) => {
  const ready = buffers.get(path)?.slots.get(groupId)
  if (ready) return ready
  let read: FileRead | null = null
  if (!buffers.has(path)) {
    const rules = readRules(path)
    try {
      read = await readDisk(path, path)
      await rules
    } catch (error) {
      // Another computer that is offline must not keep unsaved text from showing.
      if (!drafts.has(path)) throw error
    }
    if (!isOpenIn(groupId, path)) return null
  }
  const draft = drafts.get(path)
  const isNew = !buffers.has(path)
  const buffer = buffers.get(path) ?? newBuffer(path, read, draft)
  if (!buffer) return null
  buffers.set(path, buffer)
  const existing = buffer.slots.get(groupId)
  if (existing) return existing
  const first = buffer.slots.values().next().value
  const source = first ? stateOf(first) : null
  const doc = source?.doc ?? draft?.doc ?? buffer.saved ?? Text.empty
  if (isNew) {
    const cutFrom = draft ? null : cutFromOf(read)
    useStatus.getState().setLarge(path, cutFrom !== null || isLargeText(doc) ? { cutFrom } : undefined)
    useStatus.getState().setIndent(path, indentOf(path, path, doc))
  }
  if (isNew) settleBookmarks(path, doc)
  const state = EditorState.create({
    doc,
    selection: source?.selection,
    extensions: baseExtensions(path, buffer.isReadOnly, fontSize, wrap && !isLarge(path))
  })
  const position = positions.get(positionKey(groupId, path)) ?? (source ? undefined : left.get(path))
  positions.delete(positionKey(groupId, path))
  const slot: Slot = {
    state: position ? movedTo(state, position) : state,
    view: null,
    scroll: position?.scroll ?? null
  }
  buffer.slots.set(groupId, slot)
  // Language servers read an unchanged file from the disk, so files in excerpts wait for their first edit.
  if (!isLarge(path) && !groupId.startsWith(EXCERPTS)) openDocument(path, doc)
  useStatus.getState().setFormat(path, buffer.format)
  if (isNew && draft) {
    drafts.delete(path)
    if (read) compareWithDisk(path, read)
    refreshDirty(path)
  }
  return slot
}

const movedTo = (state: EditorState, { ranges, folds }: Position) => {
  const { length } = state.doc
  const inside = (pos: number) => Math.min(Math.max(pos, 0), length)
  const selection =
    ranges.length > 0
      ? EditorSelection.create(ranges.map(([anchor, head]) => EditorSelection.range(inside(anchor), inside(head))))
      : undefined
  const effects = folds
    .filter(([from, to]) => from < to && to <= length)
    .map(([from, to]) => foldEffect.of({ from, to }))
  return state.update({ selection, effects }).state
}

export const positionOf = (groupId: string, docId: string): Position | null => {
  const slot = buffers.get(docId)?.slots.get(groupId)
  if (!slot) return positions.get(positionKey(groupId, docId)) ?? null
  const state = stateOf(slot)
  const folds: Position['folds'] = []
  foldedRanges(state).between(0, state.doc.length, (from, to) => void folds.push([from, to]))
  return {
    ranges: state.selection.ranges.map((range) => [range.anchor, range.head]),
    folds,
    scroll: slot.view ? scrollOf(slot.view) : slot.scroll
  }
}

export const restorePosition = (groupId: string, docId: string, position: Position) =>
  positions.set(positionKey(groupId, docId), position)

export const restoreDraft = (docId: string, draft: Draft) => {
  closePeeksOf(docId)
  drafts.set(docId, draft)
  useEditor.getState().setDirty(docId, true)
}

export const draftOf = (docId: string): Draft | null => {
  const file = fileOf(docId)
  const doc = currentDoc(docId)
  if (!file || doc === null) return drafts.get(docId) ?? null
  const { saved, savedFormat, format, version } = file
  return { doc, saved, savedFormat, format, version }
}

// Git cannot show every file as a diff (binary now, too large, no repository), and unsaved text must not depend on it.
const openAsFile = async (groupId: string, { id, path }: DocumentTab) => {
  const draft = drafts.get(id)
  if (!draft || useEditor.getState().dirty[path]) return
  restoreDraft(path, draft)
  useEditor.getState().showAsFile(id, path)
  for (const listener of renameListeners) listener(id, path)
  const { editorFontSize, editorWordWrap } = useSettings.getState()
  await loadBuffer(path, groupId, editorFontSize, editorWordWrap)
}

export const textOfDoc = (docId: string) => currentDoc(docId)?.toString() ?? ''

// Tabs nobody looks at open too, so their text can be saved and compared with the disk like that of any other.
export const openDrafts = async () => {
  const { editorFontSize, editorWordWrap } = useSettings.getState()
  const open = async (groupId: string, tab: DocumentTab) => {
    if (tab.kind === 'file') await loadBuffer(tab.path, groupId, editorFontSize, editorWordWrap)
    else await loadDiffBuffer(tab.id, tab.root, tab.relativePath, tab.path, tab.originalPath, tab.versus)
  }
  for (const docId of [...drafts.keys()]) {
    for (const { groupId, tab } of holders()) {
      if (tab.id !== docId) continue
      try {
        await open(groupId, tab)
      } catch (error) {
        console.error('Could not open', docId, error)
        if (tab.kind === 'diff') await openAsFile(groupId, tab)
      }
    }
  }
}

export const attachView = (path: string, groupId: string, view: EditorView) => {
  const slot = buffers.get(path)?.slots.get(groupId)
  if (!slot) return false
  view.setState(slot.state)
  slot.view = view
  if (slot.scroll) {
    const { pos, offset } = slot.scroll
    const target = Math.min(pos, view.state.doc.length)
    view.dispatch({ effects: EditorView.scrollIntoView(target, { y: 'start', yMargin: -offset }) })
  }
  noteCursor(path, view)
  for (const listener of moveListeners) listener()
  return true
}

export const detachView = (path: string, groupId: string, view: EditorView) => {
  const slot = buffers.get(path)?.slots.get(groupId)
  if (!slot || slot.view !== view) return
  slot.state = view.state
  slot.scroll = scrollOf(view)
  slot.view = null
}

// Moving a tab hands its slot to the target group, so its undo history and selection go with it.
export const moveSlot = (docId: string, fromGroupId: string, toGroupId: string) => {
  const buffer = buffers.get(docId)
  const slot = buffer?.slots.get(fromGroupId)
  if (!buffer || !slot || buffer.slots.has(toGroupId)) return
  if (slot.view) {
    slot.state = slot.view.state
    slot.scroll = scrollOf(slot.view)
    slot.view = null
  }
  buffer.slots.delete(fromGroupId)
  buffer.slots.set(toGroupId, slot)
}

const reopenListeners = new Set<(path: string) => void>()

// The file is read again, and its text may be another one.
export const onReopened = (listener: (path: string) => void) => void reopenListeners.add(listener)

// Only a file without unsaved text: its text is read again from the bytes on disk.
export const reopenAs = (path: string, encoding: string | null) => {
  if (useEditor.getState().dirty[path]) return
  for (const { id } of useEditor.getState().groups) {
    const position = positionOf(id, path)
    if (position) restorePosition(id, path, position)
  }
  closePeeksOf(path)
  buffers.delete(path)
  closeDocument(path)
  useEditor.getState().setEncoding(path, encoding)
  for (const listener of reopenListeners) listener(path)
}

export const setFormat = (docId: string, format: Partial<TextFormat>) => {
  const file = fileOf(docId)
  if (!file) return
  file.format = { ...file.format, ...format }
  if (format.lineEnding) file.hasChosenLineEnding = true
  refreshDirty(docId)
}

export const savedFormatOf = (docId: string) => fileOf(docId)?.savedFormat ?? null

export const goToLine = (path: string, groupId: string, line: number, column: number) => {
  const view = buffers.get(path)?.slots.get(groupId)?.view
  if (view) applyReveal(view, { line, column: column - 1, length: 0 })
}

export const revealInFile = (path: string, reveal: EditorReveal, options?: { isPreview?: boolean }) => {
  // A line only means something in the text.
  showCode(path)
  useEditor.getState().openFile(path, options)
  const view = buffers.get(path)?.slots.get(useEditor.getState().focusedGroupId)?.view
  if (view) applyReveal(view, reveal)
  else pendingReveal = { ...reveal, path }
}

const diffListeners = new Set<() => void>()

export const subscribeDiffs = (listener: () => void) => {
  diffListeners.add(listener)
  return () => {
    diffListeners.delete(listener)
  }
}

export const diffRevision = (id: string) => diffBuffers.get(id)?.revision ?? 0

const rebuildDiff = (id: string) => {
  const buffer = diffBuffers.get(id)
  if (!buffer) return
  buffer.revision += 1
  for (const listener of diffListeners) listener()
}

const readOrNull = async (path: string) => {
  const read = await ipc.readFile(path).catch(() => null)
  return read?.type === 'text' ? read : null
}

const fileVersions = async (
  root: string,
  relativePath: string,
  originalPath: string | undefined,
  versus: DiffVersus | undefined
): Promise<GitFileVersions> => {
  if (versus) {
    const textAt = async ({ rev, name }: DiffSide) =>
      name === null ? null : (await ipc.gitFileThen(versus.root, rev, name)).text
    const [original, modified] = await Promise.all([
      textAt(versus.original),
      versus.modified ? textAt(versus.modified) : readOrNull(joinPath(root, relativePath))
    ])
    if (modified === null || typeof modified === 'object') return { original, modified }
    return { original, modified: { text: modified, format: PLAIN_FORMAT, version: '' } }
  }
  if (originalPath === undefined) return ipc.gitFileVersions(root, relativePath)
  const [original, modified] = await Promise.all([readOrNull(originalPath), readOrNull(joinPath(root, relativePath))])
  return { original: original?.text ?? null, modified }
}

const diffSides = ({ original, modified }: GitFileVersions) => {
  const doc = modified === null ? null : docText(modified.text)
  const format = modified?.format ?? PLAIN_FORMAT
  return { original, modified: doc, saved: doc, format, savedFormat: format, version: modified?.version ?? null }
}

export const loadDiffBuffer = async (
  id: string,
  root: string,
  relativePath: string,
  path: string,
  originalPath?: string,
  versus?: DiffVersus
) => {
  const existing = diffBuffers.get(id)
  if (existing) return existing
  const [versions] = await Promise.all([fileVersions(root, relativePath, originalPath, versus), readRules(path)])
  const raced = diffBuffers.get(id)
  if (raced) return raced
  const sides = diffSides(versions)
  const draft = drafts.get(id)
  const isReadOnly = versus !== undefined && versus.modified !== null
  const common = { path, theirs: null, saving: null, revision: 0, isReadOnly }
  useStatus.getState().setIndent(id, indentOf(id, path, draft?.doc ?? sides.modified ?? Text.empty))
  if (!draft) {
    const buffer: DiffBuffer = { ...common, ...sides }
    diffBuffers.set(id, buffer)
    return buffer
  }
  const read: FileRead = versions.modified ? { type: 'text', ...versions.modified } : { type: 'missing' }
  const buffer = { ...common, original: sides.original, modified: draft.doc, ...baseOf(draft, read) }
  diffBuffers.set(id, buffer)
  drafts.delete(id)
  compareWithDisk(id, read)
  refreshDirty(id)
  return buffer
}

export const diffExtensions = (id: string, fontSize: number, wrap: boolean, showLineNumbers: boolean) => {
  const buffer = diffBuffers.get(id)
  const original = readOnlyExtensions(fontSize, wrap, showLineNumbers)
  if (!buffer || buffer.modified === null || buffer.isReadOnly) return { original, modified: original }
  const modified: Extension = [
    viewExtensions(fontSize, wrap, showLineNumbers),
    indentCompartment.of(indentExtension(indentOf(id, buffer.path, buffer.modified))),
    trackView(id),
    editingKeys((update) => {
      buffer.modified = update.state.doc
      settleIfDecided(id, buffer, update.state.doc)
      refreshDirty(id)
      textChanged(buffer.path)
      if (isForwarded(update)) return
      for (const view of liveViews.get(id) ?? []) if (view !== update.view) view.dispatch(forwarded(update.changes))
    }),
    diffTheme
  ]
  return { original, modified }
}

// While the text on disk is compared, it takes the place of git's version.
export const diffOriginal = (id: string) => {
  const buffer = diffBuffers.get(id)
  if (diskChangeOf(id)?.isComparing && buffer?.theirs) return buffer.theirs.doc.toString()
  return buffer?.original ?? ''
}

export const reloadDiffIfClean = async (
  id: string,
  root: string,
  relativePath: string,
  originalPath?: string,
  versus?: DiffVersus
) => {
  const buffer = diffBuffers.get(id)
  if (!buffer || buffer.isReadOnly) return
  if (useEditor.getState().dirty[id]) {
    void syncWithDisk(id)
    return
  }
  const { version } = buffer
  let versions: GitFileVersions
  try {
    versions = await fileVersions(root, relativePath, originalPath, versus)
  } catch {
    return
  }
  const sides = diffSides(versions)
  const isSameText = sides.modified === null ? buffer.saved === null : buffer.saved?.eq(sides.modified) === true
  if (useEditor.getState().dirty[id] || diffBuffers.get(id) !== buffer || buffer.version !== version) return
  const isSame = versions.original === buffer.original && isSameText
  Object.assign(buffer, isSame ? { version: sides.version, format: sides.format, savedFormat: sides.format } : sides)
  settleDiskChange(id)
  if (!isSame) rebuildDiff(id)
}

// A buffer lives while some group has its tab; a slot while its own group does.
const dropUnowned = () => {
  const owners = new Map<string, Set<string>>()
  const discarded = new Set<string>()
  const own = (docId: string, groupId: string) => owners.set(docId, (owners.get(docId) ?? new Set()).add(groupId))
  for (const { groupId, tab } of holders()) own(tab.id, groupId)
  for (const [groupId, { docId }] of peeks) {
    const buffer = buffers.get(docId)
    // Without a tab, unsaved text is what the user chose not to save.
    if (buffer && !owners.has(docId) && isUnsaved(docOf(buffer), buffer)) discarded.add(docId)
    else own(docId, groupId)
  }
  for (const docId of discarded) closePeeksOf(docId)
  for (const [path, buffer] of buffers) {
    const groupIds = owners.get(path)
    if (!groupIds) {
      for (const groupId of buffer.slots.keys()) if (!isHidden(groupId)) rememberLeft(path, groupId)
      buffers.delete(path)
      closeDocument(path)
    } else {
      const slotIds = [...buffer.slots.keys()]
      const [first] = slotIds
      const [heir] = groupIds
      // The tab of a file edited in a Peek may never have been in front, and then the text is only in the Peek's slot.
      if (first !== undefined && heir !== undefined && !slotIds.some((id) => groupIds.has(id)))
        moveSlot(path, first, heir)
      for (const groupId of buffer.slots.keys()) if (!groupIds.has(groupId)) buffer.slots.delete(groupId)
    }
  }
  for (const id of diffBuffers.keys()) if (!owners.has(id)) diffBuffers.delete(id)
  for (const id of drafts.keys()) if (!owners.has(id)) drafts.delete(id)
  for (const id of untidy) if (!owners.has(id)) untidy.delete(id)
}

useEditor.subscribe((state, previous) => {
  if (state.groups !== previous.groups) dropUnowned()
})

// For a Peek whose buffer goes away or whose file has another path: its editor would take keys that reach no file.
const closePeeksOf = (docId: string) => {
  const gone = [...peeks].filter(([, peek]) => peek.docId === docId)
  const buffer = buffers.get(docId)
  for (const [groupId] of gone) {
    peeks.delete(groupId)
    buffer?.slots.delete(groupId)
  }
  if (gone.length > 0 && buffer?.slots.size === 0) {
    buffers.delete(docId)
    closeDocument(docId)
  }
  for (const [, { onGone }] of gone) onGone()
}

export const openPeekGroup = (id: number, docId: string, onGone: () => void) => {
  peeks.set(peekGroup(id), { docId, onGone })
  dropUnowned()
  return peekGroup(id)
}

export const closePeekGroup = (id: number) => {
  peeks.delete(peekGroup(id))
  dropUnowned()
}

// Tabs move to the new paths; a moved file's unsaved text goes with it, though its undo history does not.
export const followMovedFiles = (moves: ReadonlyArray<MovedPath>) => {
  const { dirty, retargetTabs } = useEditor.getState()
  const moving = new Map<string, { to: string; draft: Draft | null }>()
  for (const { groupId, tab } of holders()) {
    const target = movedPath(tab.path, moves)
    if (target === tab.path) continue
    const to = movedId(tab, target)
    const position = diffBuffers.has(tab.id) || isHidden(groupId) ? null : positionOf(groupId, tab.id)
    if (position) restorePosition(groupId, to, position)
    if (!dirty[tab.id]) continue
    // An open diff keeps its buffer; anything else opens again from its text.
    moving.set(tab.id, { to, draft: diffBuffers.has(tab.id) ? null : draftOf(tab.id) })
  }
  for (const [id, buffer] of [...diffBuffers]) {
    const target = movedPath(buffer.path, moves)
    if (target === buffer.path || buffer.isReadOnly) continue
    diffBuffers.delete(id)
    diffBuffers.set(movedId({ kind: 'diff', id, path: buffer.path }, target), buffer)
    // The same object, so a save that is still running ends there and writes to the new place.
    buffer.path = target
  }
  for (const docId of new Set([...peeks.values()].map((peek) => peek.docId)))
    if (movedPath(docId, moves) !== docId) closePeeksOf(docId)
  retargetTabs(moves)
  for (const listener of moveFilesListeners) listener(moves)
  for (const [from, { to, draft }] of moving) {
    if (draft) restoreDraft(to, draft)
    for (const listener of renameListeners) listener(from, to)
  }
  void openDrafts()
}
