import { Text } from '@codemirror/state'
import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { baseName } from '@/features/files/paths'
import { ipc } from '@/lib/ipc'
import type { EditorDraft } from '@/lib/ipc'
import { isRecord, numberOr, oneOf, parseList, stringOr } from '@/lib/parse'
import { ideWindowKey } from '@/lib/window'
import type { Bookmark } from './bookmark-places'
import { draftOf, onEdit, onMove, onRename, openDrafts, positionOf, restoreDraft, restorePosition } from './buffers'
import type { Draft, Position } from './buffers'
import { LARGE_TEXT, MAX_CLOSED_TABS, MAX_EDITOR_GROUPS, MAX_RECENT_FILES } from './constants'
import { newGroupId, useEditor } from './store'
import { openDocuments, tidied } from './tabs'
import type { ClosedTab, DiffSide, DiffVersus, DocumentTab, EditorTab } from './types'

const WRITE_DELAY_MS = 1000

type SavedGroup = { tabs: Array<EditorTab>; activeId: string | null; positions: Record<string, Position> }

type Session = {
  // The project of an IDE window, and whether it was open when the app ended.
  key: string | null
  isOpen: boolean
  focused: number
  groups: Array<SavedGroup>
  closed: Array<ClosedTab>
  recent: Array<string>
  encodings: Record<string, string>
  languages: Record<string, string>
  indents: Record<string, string>
  bookmarks: Record<string, ReadonlyArray<Bookmark>>
}

const parseSide = (raw: unknown): DiffSide | null => {
  if (!isRecord(raw) || typeof raw.rev !== 'string' || typeof raw.label !== 'string') return null
  return { rev: raw.rev, label: raw.label, name: stringOr(raw.name, null) }
}

const parseVersus = (raw: unknown): DiffVersus | null => {
  if (!isRecord(raw) || typeof raw.root !== 'string') return null
  const [original, modified] = [parseSide(raw.original), parseSide(raw.modified)]
  // A side that cannot be read must not become the file on disk, which can be edited.
  return original && (modified || raw.modified === null) ? { root: raw.root, original, modified } : null
}

const parseTab = (raw: unknown): EditorTab | null => {
  if (!isRecord(raw) || typeof raw.path !== 'string' || typeof raw.id !== 'string') return null
  const { id, path } = raw
  const name = baseName(path)
  const marks = { ...(raw.isPreview === true && { isPreview: true }), ...(raw.isPinned === true && { isPinned: true }) }
  if (raw.kind === 'file') return { kind: 'file', id: path, path, name, ...marks }
  if (raw.kind !== 'diff' || typeof raw.root !== 'string' || typeof raw.relativePath !== 'string') return null
  const versus = raw.versus === undefined ? null : parseVersus(raw.versus)
  if (raw.versus !== undefined && !versus) return null
  return {
    kind: 'diff',
    id,
    path,
    name,
    root: raw.root,
    relativePath: raw.relativePath,
    mode: oneOf(raw.mode, ['split', 'inline'], 'split'),
    hideWhitespace: raw.hideWhitespace === true,
    ...(typeof raw.originalPath === 'string' && { originalPath: raw.originalPath }),
    ...(versus && { versus }),
    ...marks
  }
}

// A plain tab is how it was written before the place was kept too.
const parseClosed = (raw: unknown): ClosedTab | null => {
  const tab = parseTab(isRecord(raw) && isRecord(raw.tab) ? raw.tab : raw)
  return tab && { tab, index: numberOr(isRecord(raw) ? raw.index : null, Number.MAX_SAFE_INTEGER) }
}

const parsePair = (raw: unknown): [number, number] | null => {
  if (!Array.isArray(raw)) return null
  const [first, second] = [numberOr(raw[0], null), numberOr(raw[1], null)]
  return first === null || second === null ? null : [first, second]
}

const parsePosition = (raw: unknown): Position | null => {
  if (!isRecord(raw)) return null
  const scroll = isRecord(raw.scroll)
    ? { pos: numberOr(raw.scroll.pos, 0), offset: numberOr(raw.scroll.offset, 0) }
    : null
  return { ranges: parseList(raw.ranges, parsePair), folds: parseList(raw.folds, parsePair), scroll }
}

const parseGroup = (raw: unknown): SavedGroup | null => {
  if (!isRecord(raw)) return null
  const tabs = tidied(
    parseList(raw.tabs, parseTab).filter((tab, index, all) => all.findIndex((other) => other.id === tab.id) === index)
  )
  if (tabs.length === 0) return null
  const saved = isRecord(raw.positions) ? raw.positions : {}
  const positions = Object.fromEntries(
    tabs.flatMap((tab) => {
      const position = parsePosition(saved[tab.id])
      return position ? [[tab.id, position]] : []
    })
  )
  const active = stringOr(raw.activeId, null)
  return { tabs, activeId: tabs.some((tab) => tab.id === active) ? active : (tabs[0]?.id ?? null), positions }
}

const parseChoices = (raw: unknown): Record<string, string> =>
  isRecord(raw)
    ? Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    : {}

const parseBookmark = (raw: unknown): Bookmark | null => {
  const line = isRecord(raw) ? numberOr(raw.line, 0) : 0
  return isRecord(raw) && Number.isInteger(line) && line > 0 ? { line, text: stringOr(raw.text, '') } : null
}

const parseBookmarks = (raw: unknown): Session['bookmarks'] =>
  isRecord(raw)
    ? Object.fromEntries(
        Object.entries(raw)
          .map(([path, bookmarks]) => [path, parseList(bookmarks, parseBookmark)] as const)
          .filter(([, bookmarks]) => bookmarks.length > 0)
      )
    : {}

export const parseSession = (raw: unknown): Session => {
  const saved = isRecord(raw) ? raw : {}
  return {
    key: stringOr(saved.key, null),
    isOpen: saved.isOpen === true,
    focused: numberOr(saved.focused, 0),
    groups: parseList(saved.groups, parseGroup).slice(0, MAX_EDITOR_GROUPS),
    closed: parseList(saved.closed, parseClosed).slice(-MAX_CLOSED_TABS),
    recent: parseList(saved.recent, (path) => stringOr(path, null)).slice(0, MAX_RECENT_FILES),
    encodings: parseChoices(saved.encodings),
    languages: parseChoices(saved.languages),
    indents: parseChoices(saved.indents),
    bookmarks: parseBookmarks(saved.bookmarks)
  }
}

// Excerpts end with the window, but worktree cleanup and the next start must know of the text only they hold.
export const tabsToKeep = (
  tabs: ReadonlyArray<EditorTab>,
  dirty: Readonly<Record<string, boolean>>
): Array<DocumentTab> => {
  const kept = tabs.flatMap((tab) => (tab.kind === 'excerpts' ? [] : [tab]))
  const held = openDocuments([{ tabs: tabs.filter((tab) => tab.kind === 'excerpts') }])
  return [...kept, ...held.filter(({ id }) => dirty[id] && !kept.some((tab) => tab.id === id))]
}

const currentSession = (isOpen: boolean): Session => {
  const { groups, dirty, focusedGroupId, closed, recent, encodings, languages, indents, bookmarks } =
    useEditor.getState()
  return {
    key: ideWindowKey,
    isOpen,
    focused: Math.max(
      groups.findIndex((group) => group.id === focusedGroupId),
      0
    ),
    groups: groups.map(({ id, tabs, activeId }) => ({
      tabs: tabsToKeep(tabs, dirty),
      activeId,
      positions: Object.fromEntries(
        tabs.flatMap((tab) => {
          const position = positionOf(id, tab.id)
          return position ? [[tab.id, position]] : []
        })
      )
    })),
    closed,
    recent,
    encodings,
    languages,
    indents,
    bookmarks
  }
}

const toDraft = ({ text, savedText, format, savedFormat, version }: EditorDraft): Draft => ({
  doc: Text.of(text.split('\n')),
  saved: savedText === null ? null : Text.of(savedText.split('\n')),
  format,
  savedFormat,
  version
})

const fromDraft = (id: string, { doc, saved, format, savedFormat, version }: Draft): EditorDraft => ({
  id,
  text: doc.toString(),
  savedText: saved && doc.length + saved.length <= LARGE_TEXT ? saved.toString() : null,
  format,
  savedFormat,
  version
})

// Drafts on disk, those that are too much to keep, and those that could not be written.
const kept = new Set<string>()
const refused = new Set<string>()
const failed = new Set<string>()

// Drafts under the names their files had before, which go once the text is written under the new one.
const replaced = new Map<string, Array<string>>()

const waiting = new Map<string, ReturnType<typeof setTimeout>>()

// Writes of one draft go one after another, so an older text never lands on a newer one.
const writes = new Map<string, Promise<void>>()

const queue = (docId: string, write: () => Promise<void>) => {
  const run = (writes.get(docId) ?? Promise.resolve())
    .then(write)
    .catch((error: unknown) => console.error('Could not keep the unsaved text', error))
  writes.set(docId, run)
  void run.then(() => {
    if (writes.get(docId) === run) writes.delete(docId)
  })
}

const dropReplaced = (docId: string) => {
  for (const before of replaced.get(docId) ?? []) queue(before, () => ipc.editorDraftDrop(before))
  replaced.delete(docId)
}

const tellNotKept = (error: unknown) => {
  const reason = error instanceof Error ? error.message : String(error)
  toast.error(t`Unsaved text is not kept for a restart: ${reason}`, { id: 'drafts' })
}

const writeDraft = (docId: string) => {
  clearTimeout(waiting.get(docId))
  waiting.delete(docId)
  queue(docId, async () => {
    const draft = useEditor.getState().dirty[docId] ? draftOf(docId) : null
    if (!draft) return
    kept.add(docId)
    try {
      const isKept = await ipc.editorDraftSave(fromDraft(docId, draft))
      failed.delete(docId)
      if (!isKept) {
        refused.add(docId)
        return
      }
      refused.delete(docId)
      dropReplaced(docId)
    } catch (error) {
      if (failed.size === 0) tellNotKept(error)
      failed.add(docId)
    }
  })
}

const dropDraft = (docId: string) => {
  clearTimeout(waiting.get(docId))
  waiting.delete(docId)
  refused.delete(docId)
  failed.delete(docId)
  dropReplaced(docId)
  if (kept.delete(docId) || writes.has(docId)) queue(docId, () => ipc.editorDraftDrop(docId))
}

const renameDraft = (from: string, to: string) => {
  clearTimeout(waiting.get(from))
  waiting.delete(from)
  refused.delete(from)
  failed.delete(from)
  if (kept.delete(from)) replaced.set(to, [...(replaced.get(from) ?? []), from])
  replaced.delete(from)
  writeDraft(to)
}

const noteEdit = (docId: string, isUnsaved: boolean) => {
  if (!isUnsaved) {
    dropDraft(docId)
    return
  }
  // Turning a big text into a message takes long enough to feel, so it is written less often.
  // Counted from the first key, not the last one, so steady typing is written too.
  if (waiting.has(docId)) return
  const share = (draftOf(docId)?.doc.length ?? 0) / LARGE_TEXT
  waiting.set(
    docId,
    setTimeout(() => writeDraft(docId), WRITE_DELAY_MS * Math.max(share, 1))
  )
}

// False from the moment the user closes the window, so nothing written on its way out opens it again.
let isWindowOpen = true

let sessionTimer: ReturnType<typeof setTimeout> | undefined
let lastSession = ''

const writeSession = async () => {
  clearTimeout(sessionTimer)
  sessionTimer = undefined
  const session = currentSession(isWindowOpen)
  const text = JSON.stringify(session)
  if (text === lastSession) return
  lastSession = text
  await ipc.editorSessionSave(session)
}

const logSession = (error: unknown) => console.error('Could not keep the open files', error)

const noteSession = () => {
  sessionTimer ??= setTimeout(() => void writeSession().catch(logSession), WRITE_DELAY_MS)
}

export const flushEditor = async () => {
  for (const docId of new Set([...waiting.keys(), ...failed])) writeDraft(docId)
  await Promise.all([writeSession().catch(logSession), ...writes.values()])
}

export const flushBeforeClosing = () => {
  isWindowOpen = false
  return flushEditor()
}

export const unkeptTabs = () => {
  const isUnkept = (docId: string) => refused.has(docId) || failed.has(docId)
  return openDocuments(useEditor.getState().groups).filter((tab) => isUnkept(tab.id))
}

export const dropDrafts = async (docIds: ReadonlyArray<string>) => {
  for (const docId of docIds) dropDraft(docId)
  await Promise.all(writes.values())
}

const flushBeforeLeaving = async (saveState: () => Promise<void>) => {
  // Said before the work: turning a big text into a message keeps the window from answering.
  await ipc.editorFlushed(true, 0)
  const saved = saveState().catch((error: unknown) => console.error('Could not save state', error))
  await Promise.all([flushEditor(), saved])
  await ipc.editorFlushed(false, unkeptTabs().length)
}

const dropClosed = () => {
  const open = new Set(openDocuments(useEditor.getState().groups).map((tab) => tab.id))
  for (const docId of [...kept, ...waiting.keys(), ...failed]) if (!open.has(docId)) dropDraft(docId)
}

const watch = (saveState: () => Promise<void>) => {
  onEdit(noteEdit)
  onMove(noteSession)
  onRename(renameDraft)
  useEditor.subscribe((state, previous) => {
    noteSession()
    if (state.groups === previous.groups) return
    // A renamed file closes under its old name first, and its draft must outlive that.
    queueMicrotask(dropClosed)
  })
  window.addEventListener('blur', () => void flushEditor())
  ipc
    .onEditorFlush(() => {
      flushBeforeLeaving(saveState).catch((error: unknown) => console.error('Could not keep the open files', error))
    })
    .catch((error: unknown) => console.error('Could not listen for the end of the app', error))
}

export const restoreEditor = async (saveState: () => Promise<void>) => {
  const { session, drafts } = await ipc.editorStateLoad().catch((error: unknown) => {
    console.error('Could not read the open files', error)
    return { session: null, drafts: [] }
  })
  const saved = parseSession(session)
  const { closed, recent, encodings, languages, indents, bookmarks } = saved
  useEditor.setState({ closed, recent, encodings, languages, indents, bookmarks })
  const ids = saved.groups.map(() => newGroupId())
  const open = new Set(saved.groups.flatMap((group) => group.tabs.map((tab) => tab.id)))
  const focusedGroupId = ids[saved.focused] ?? ids[0]
  if (focusedGroupId !== undefined) {
    const groups = saved.groups.map((group, index) => ({
      id: ids[index] ?? newGroupId(),
      tabs: group.tabs,
      activeId: group.activeId
    }))
    const focused = groups.find((group) => group.id === focusedGroupId)
    const active = focused?.tabs.find((tab) => tab.id === focused.activeId)
    const activePath = active && active.kind !== 'excerpts' ? active.path : null
    useEditor.setState({ groups, focusedGroupId, activePath })
    saved.groups.forEach((group, index) => {
      for (const [tabId, position] of Object.entries(group.positions))
        restorePosition(ids[index] ?? '', tabId, position)
    })
  }
  for (const draft of drafts) {
    kept.add(draft.id)
    // Unsaved text whose tab is not in the session comes back as a plain file.
    const id = open.has(draft.id) ? draft.id : draft.id.replace(/^\w+(?: [^\n]*?)?:(?=\/[^/])/, '')
    if (!open.has(id)) useEditor.getState().openFile(id)
    open.add(id)
    restoreDraft(id, toDraft(draft))
  }
  watch(saveState)
  void openDrafts()
}
