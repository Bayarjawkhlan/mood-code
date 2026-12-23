import { Annotation, EditorState, Text, Transaction } from '@codemirror/state'
import type { ChangeSet, ChangeSpec, Extension } from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'
import type { ViewUpdate } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { isRemotePath } from '@/features/environments/mirror'
import { readFileAt, writeFileAt } from '@/features/environments/utils'
import { joinPath, movedPath } from '@/features/files/paths'
import { PLAIN_FORMAT } from '@/features/files/text'
import { formatDocument } from '@/features/formatter/utils'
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
import { useSettings } from '@/features/settings/store'
import { projectRootOf } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { GitFileVersions, MovedPath, TextFile, TextFormat } from '@/lib/ipc'
import { changeBetween } from './changes'
import { diffTheme, editingKeys, readOnlyExtensions, viewExtensions } from './extensions'
import { useEditor } from './store'
import type { EditorReveal, EditorTab } from './types'

// One slot per editor group showing the file: its own state keeps that group's selection and undo history. `view` is
// set while the group's view shows the slot; `state` is stale until the view lets go of it.
type Slot = { state: EditorState; view: EditorView | null }

// CodeMirror holds every document with \n; `format` is what a save puts back.
type Buffer = { saved: Text; format: TextFormat; slots: Map<string, Slot> }

const buffers = new Map<string, Buffer>()

// Every editable view showing a document, so format, save and the document's other copies reach it.
const liveViews = new Map<string, Set<EditorView>>()

let pendingReveal: (EditorReveal & { path: string }) | null = null

// Unsaved text of a moved or renamed file, used instead of the disk text when its buffer opens at the new path.
const carried = new Map<string, Text>()

// Marks a change forwarded from another copy of the document, so it is not forwarded back.
const synced = Annotation.define<boolean>()

const forwarded = (changes: ChangeSet) => ({
  changes,
  annotations: [synced.of(true), Transaction.addToHistory.of(false)]
})

const isForwarded = (update: ViewUpdate) => update.transactions.some((transaction) => transaction.annotation(synced))

const docText = (text: string) => Text.of(text.split('\n'))

// `Text.eq` skips the subtrees an edit left shared, so this stays cheap on every keystroke.
const isUnsaved = (doc: Text | undefined | null, saved: Text) => !doc?.eq(saved)

const stateOf = (slot: Slot) => slot.view?.state ?? slot.state

const docOf = (buffer: Buffer) => {
  const slot = buffer.slots.values().next().value
  return slot ? stateOf(slot).doc : null
}

const openDocuments = () => [...buffers.values()].flatMap((buffer) => docOf(buffer) ?? [])

const applyToSlot = (slot: Slot, changes: ChangeSet) => {
  if (slot.view) slot.view.dispatch(forwarded(changes))
  else slot.state = slot.state.update(forwarded(changes)).state
}

const firstLiveView = (docId: string) => liveViews.get(docId)?.values().next().value ?? null

const applyReveal = (view: EditorView, { line, column, length }: EditorReveal) => {
  const { doc } = view.state
  const target = doc.line(Math.min(Math.max(line, 1), doc.lines))
  const from = Math.min(target.from + column, target.to)
  const to = Math.min(from + length, target.to)
  view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) })
  view.focus()
}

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

const currentText = (docId: string) => {
  const file = buffers.get(docId)
  if (file) return docOf(file)?.toString() ?? null
  return firstLiveView(docId)?.state.doc.toString() ?? diffBuffers.get(docId)?.modified?.toString() ?? null
}

// A change from outside the views (format, reload) goes into one live view, whose listener forwards it to the others.
const applyToFile = (path: string, buffer: Buffer, changes: ChangeSpec, isUndoable: boolean) => {
  const annotations = isUndoable ? [] : [Transaction.addToHistory.of(false)]
  const slots = [...buffer.slots.values()]
  const live = slots.find((slot) => slot.view)
  if (live?.view) return live.view.dispatch({ changes, annotations })
  let applied: ChangeSet | null = null
  for (const slot of slots) {
    const transaction = slot.state.update({ changes, annotations })
    slot.state = transaction.state
    applied ??= transaction.changes
  }
  const doc = docOf(buffer)
  if (applied && doc) changeDocument(path, applied, doc)
  useEditor.getState().setDirty(path, isUnsaved(doc, buffer.saved))
}

const replaceText = (tabId: string, text: string) => {
  const current = currentText(tabId)
  if (current === null || current === text) return
  const changes = changeBetween(current, text)
  const file = buffers.get(tabId)
  if (file) return applyToFile(tabId, file, changes, true)
  const view = firstLiveView(tabId)
  const diffBuffer = diffBuffers.get(tabId)
  if (view) {
    view.dispatch({ changes })
  } else if (diffBuffer) {
    diffBuffer.modified = docText(text)
    useEditor.getState().setDirty(tabId, isDiffUnsaved(diffBuffer))
  }
}

export const formatTab = async (tabId: string) => {
  const tab = useEditor
    .getState()
    .groups.flatMap((group) => group.tabs)
    .find((item) => item.id === tabId)
  if (!tab) return
  const root = tab.kind === 'diff' ? tab.root : projectRootOf(tab.path)
  const text = currentText(tabId)
  if (isRemotePath(tab.path)) return
  if (!root || text === null) return
  const formatted = await formatDocument(root, tab.path, text)
  // Typing during a slow formatter wins over its output.
  if (formatted === null || currentText(tabId) !== text) return
  replaceText(tabId, formatted)
}

const saveFile = async (path: string) => {
  const buffer = buffers.get(path)
  if (!buffer) return
  if (useSettings.getState().formatOnSave) await formatTab(path)
  const written = docOf(buffer)
  if (!written) return
  try {
    await writeFileAt(path, written.toString(), buffer.format, { type: 'any' })
    buffer.saved = written
    saveDocument(path)
    // Typing during the write is not on disk, so it stays unsaved.
    useEditor.getState().setDirty(path, isUnsaved(docOf(buffer), written))
  } catch (error) {
    const reason = String(error)
    toast.error(t`Could not save: ${reason}`)
  }
}

const editingExtensions = (tabId: string, onChange: (update: ViewUpdate) => void): Extension => [
  trackView(tabId),
  editingKeys(onChange)
]

const revealRange = (path: string, { start, end }: LspRange) =>
  revealInFile(path, {
    line: start.line + 1,
    column: start.character,
    length: end.line === start.line ? Math.max(end.character - start.character, 0) : 0
  })

// A library's own files (node_modules, TypeScript's lib.*.d.ts) open from Go to Definition for reading only.
const isReadOnlyPath = (path: string) =>
  path.includes('/node_modules/') || (path.endsWith('.d.ts') && projectRootOf(path) === null)

const baseExtensions = (path: string, fontSize: number, wrap: boolean): Extension => [
  viewExtensions(fontSize, wrap),
  editingExtensions(path, (update) => {
    const buffer = buffers.get(path)
    if (!buffer) return
    const slots = [...buffer.slots.values()]
    const source = slots.find((slot) => slot.view === update.view)
    if (!source) return
    if (!isForwarded(update)) {
      for (const slot of slots) if (slot !== source) applyToSlot(slot, update.changes)
      changeDocument(path, update.changes, update.state.doc)
    }
    useEditor.getState().setDirty(path, isUnsaved(update.state.doc, buffer.saved))
  }),
  isLanguagePath(path) ? languageFeatures(path, revealRange) : [],
  completionFeatures({ path, project: projectRootOf(path) ?? path, documents: openDocuments }),
  isReadOnlyPath(path) ? EditorState.readOnly.of(true) : []
]

const isOpenIn = (groupId: string, docId: string) =>
  useEditor.getState().groups.some((group) => group.id === groupId && group.tabs.some((tab) => tab.id === docId))

// A group opening a file another group already has gets a copy of the current document, not the file on disk.
export const loadBuffer = async (path: string, groupId: string, fontSize: number, wrap: boolean) => {
  const ready = buffers.get(path)?.slots.get(groupId)
  if (ready) return ready
  let buffer = buffers.get(path)
  if (!buffer) {
    const { text, format } = await readFileAt(path)
    if (!isOpenIn(groupId, path)) return null
    buffer = buffers.get(path) ?? { saved: docText(text), format, slots: new Map() }
    buffers.set(path, buffer)
  }
  const existing = buffer.slots.get(groupId)
  if (existing) return existing
  const first = buffer.slots.values().next().value
  const source = first ? stateOf(first) : null
  const moved = source ? undefined : carried.get(path)
  const doc = source?.doc ?? moved ?? buffer.saved
  carried.delete(path)
  const slot: Slot = {
    state: EditorState.create({
      doc,
      selection: source?.selection,
      extensions: baseExtensions(path, fontSize, wrap)
    }),
    view: null
  }
  buffer.slots.set(groupId, slot)
  openDocument(path, doc)
  if (moved) useEditor.getState().setDirty(path, isUnsaved(doc, buffer.saved))
  return slot
}

export const attachView = (path: string, groupId: string, view: EditorView) => {
  const slot = buffers.get(path)?.slots.get(groupId)
  if (!slot) return false
  view.setState(slot.state)
  slot.view = view
  return true
}

export const detachView = (path: string, groupId: string, view: EditorView) => {
  const slot = buffers.get(path)?.slots.get(groupId)
  if (!slot || slot.view !== view) return
  slot.state = view.state
  slot.view = null
}

// Moving a tab hands its slot to the target group, so its undo history and selection go with it.
export const moveSlot = (docId: string, fromGroupId: string, toGroupId: string) => {
  const buffer = buffers.get(docId)
  const slot = buffer?.slots.get(fromGroupId)
  if (!buffer || !slot || buffer.slots.has(toGroupId)) return
  if (slot.view) {
    slot.state = slot.view.state
    slot.view = null
  }
  buffer.slots.delete(fromGroupId)
  buffer.slots.set(toGroupId, slot)
}

export const revealInFile = (path: string, reveal: EditorReveal) => {
  useEditor.getState().openFile(path)
  const view = buffers.get(path)?.slots.get(useEditor.getState().focusedGroupId)?.view
  if (view) applyReveal(view, reveal)
  else pendingReveal = { ...reveal, path }
}

export const reloadIfClean = async (path: string) => {
  const buffer = buffers.get(path)
  if (!buffer || useEditor.getState().dirty[path]) return
  let file: TextFile
  try {
    file = await readFileAt(path)
  } catch {
    return
  }
  const disk = docText(file.text)
  const doc = docOf(buffer)
  buffer.format = file.format
  if (disk.eq(buffer.saved) || !doc || useEditor.getState().dirty[path]) return
  buffer.saved = disk
  // Only the changed range is replaced, so selections and scroll stay; a reload is not an edit to undo.
  applyToFile(path, buffer, changeBetween(doc.toString(), disk.toString()), false)
}

export const isOpenBuffer = (path: string) => buffers.has(path)

// Another window may have saved a file this one shows, from a folder this window does not watch.
export const reloadOpenBuffers = () => {
  for (const path of buffers.keys()) void reloadIfClean(path)
}

// `modified` is null when the file was deleted from the work tree; such a diff is read-only. Every view of the diff
// rebuilds from the buffer when `revision` moves, so copies in both groups never hold different text.
type DiffBuffer = {
  path: string
  original: string | null
  modified: Text | null
  saved: Text | null
  format: TextFormat
  revision: number
}

const diffBuffers = new Map<string, DiffBuffer>()

const diffListeners = new Set<() => void>()

export const subscribeDiffs = (listener: () => void) => {
  diffListeners.add(listener)
  return () => {
    diffListeners.delete(listener)
  }
}

export const diffRevision = (id: string) => diffBuffers.get(id)?.revision ?? 0

const isDiffUnsaved = ({ modified, saved }: DiffBuffer) => modified !== null && (saved === null || !modified.eq(saved))

const readOrNull = async (path: string) => {
  const read = await ipc.readFile(path).catch(() => null)
  return read?.type === 'text' ? read : null
}

const fileVersions = async (
  root: string,
  relativePath: string,
  originalPath: string | undefined
): Promise<GitFileVersions> => {
  if (originalPath === undefined) return ipc.gitFileVersions(root, relativePath)
  const [original, modified] = await Promise.all([readOrNull(originalPath), readOrNull(joinPath(root, relativePath))])
  return { original: original?.text ?? null, modified }
}

export const loadDiffBuffer = async (
  id: string,
  root: string,
  relativePath: string,
  path: string,
  originalPath?: string
) => {
  const existing = diffBuffers.get(id)
  if (existing) return existing
  const versions = await fileVersions(root, relativePath, originalPath)
  const raced = diffBuffers.get(id)
  if (raced) return raced
  const modified = versions.modified === null ? null : docText(versions.modified.text)
  const format = versions.modified?.format ?? PLAIN_FORMAT
  const buffer: DiffBuffer = { path, original: versions.original, modified, saved: modified, format, revision: 0 }
  diffBuffers.set(id, buffer)
  return buffer
}

const saveDiff = async (id: string) => {
  const buffer = diffBuffers.get(id)
  if (!buffer || buffer.modified === null) return
  if (useSettings.getState().formatOnSave) await formatTab(id)
  const written = buffer.modified
  if (written === null) return
  try {
    await ipc.writeFile(buffer.path, written.toString(), buffer.format, { type: 'any' })
    buffer.saved = written
    useEditor.getState().setDirty(id, isDiffUnsaved(buffer))
  } catch (error) {
    const reason = String(error)
    toast.error(t`Could not save: ${reason}`)
  }
}

export const diffExtensions = (id: string, fontSize: number, wrap: boolean, showLineNumbers: boolean) => {
  const buffer = diffBuffers.get(id)
  const original = readOnlyExtensions(fontSize, wrap, showLineNumbers)
  if (!buffer || buffer.modified === null) return { original, modified: original }
  const modified: Extension = [
    viewExtensions(fontSize, wrap, showLineNumbers),
    editingExtensions(id, (update) => {
      buffer.modified = update.state.doc
      useEditor.getState().setDirty(id, isDiffUnsaved(buffer))
      if (isForwarded(update)) return
      for (const view of liveViews.get(id) ?? []) if (view !== update.view) view.dispatch(forwarded(update.changes))
    }),
    diffTheme
  ]
  return { original, modified }
}

export const reloadDiffIfClean = async (id: string, root: string, relativePath: string, originalPath?: string) => {
  const buffer = diffBuffers.get(id)
  if (!buffer || useEditor.getState().dirty[id]) return
  let versions: GitFileVersions
  try {
    versions = await fileVersions(root, relativePath, originalPath)
  } catch {
    return
  }
  const modified = versions.modified === null ? null : docText(versions.modified.text)
  const isSameSaved = modified === null ? buffer.saved === null : buffer.saved?.eq(modified) === true
  if ((versions.original === buffer.original && isSameSaved) || useEditor.getState().dirty[id]) return
  const format = versions.modified?.format ?? PLAIN_FORMAT
  Object.assign(buffer, {
    original: versions.original,
    modified,
    saved: modified,
    format,
    revision: buffer.revision + 1
  })
  for (const listener of diffListeners) listener()
}

export const saveTab = (tab: EditorTab) => (tab.kind === 'diff' ? saveDiff(tab.id) : saveFile(tab.path))

// A buffer lives while some group has its tab; a slot while its own group does.
useEditor.subscribe((state, previous) => {
  if (state.groups === previous.groups) return
  const owners = new Map<string, Set<string>>()
  for (const group of state.groups) {
    for (const tab of group.tabs) owners.set(tab.id, (owners.get(tab.id) ?? new Set()).add(group.id))
  }
  for (const [path, buffer] of buffers) {
    const groupIds = owners.get(path)
    if (!groupIds) {
      buffers.delete(path)
      closeDocument(path)
    } else {
      for (const groupId of buffer.slots.keys()) if (!groupIds.has(groupId)) buffer.slots.delete(groupId)
    }
  }
  for (const id of diffBuffers.keys()) if (!owners.has(id)) diffBuffers.delete(id)
})

// Tabs move to the new paths; a moved file's unsaved text goes with it, though its undo history does not.
export const followMovedFiles = (moves: ReadonlyArray<MovedPath>) => {
  const { dirty, retargetTabs } = useEditor.getState()
  for (const [path, buffer] of buffers) {
    const target = movedPath(path, moves)
    const doc = docOf(buffer)
    if (target !== path && doc && dirty[path]) carried.set(target, doc)
  }
  for (const [id, buffer] of [...diffBuffers]) {
    const target = movedPath(buffer.path, moves)
    if (target === buffer.path) continue
    diffBuffers.delete(id)
    diffBuffers.set(`diff:${target}`, { ...buffer, path: target })
  }
  retargetTabs(moves)
}
