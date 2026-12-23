import type { Box, DropSide } from '@/lib/drop-zones'

type TabMarks = {
  isPreview?: boolean
  isPinned?: boolean
}

type FileTab = TabMarks & { kind: 'file'; id: string; path: string; name: string }

// A file in a commit, a branch or a tag. `name` is relative to the repository's top folder, null where it has no such file.
export type DiffSide = { rev: string; name: string | null; label: string }

// `modified` is null for the file as it is now, which can be edited.
export type DiffVersus = { root: string; original: DiffSide; modified: DiffSide | null }

// `mode` and `hideWhitespace` start from Settings → Editor when the tab opens, then belong to the tab.
export type DiffTab = TabMarks & {
  kind: 'diff'
  id: string
  path: string
  name: string
  root: string
  relativePath: string
  mode: DiffMode
  hideWhitespace: boolean
  // Compares against this file instead of git's version: an agent's conflict copy from another environment.
  originalPath?: string
  // Another version from Git instead of the last commit.
  versus?: DiffVersus
}

// The files whose excerpts one editor shows. It has no file of its own, and it ends with the window.
type ExcerptsTab = TabMarks & { kind: 'excerpts'; id: string; name: string; files: ReadonlyArray<string> }

export type DocumentTab = FileTab | DiffTab

export type EditorTab = DocumentTab | ExcerptsTab

export type ClosedTab = { tab: EditorTab; index: number }

export type DiffMode = 'split' | 'inline'

// `line` is 1-based; `column` and `length` count UTF-16 code units within that line.
export type EditorReveal = { line: number; column: number; length: number }

export type EditorGroup = { id: string; tabs: Array<EditorTab>; activeId: string | null }

// A tab's id is its document's id, so copies of one file in both groups share it; the group tells them apart.
export type TabRef = { groupId: string; tabId: string }

// `unsaved` holds the dirty documents whose last open copy is among `targets`.
export type CloseRequest = { targets: Array<TabRef>; unsaved: Array<DocumentTab> }

export type TabMode = 'copy' | 'move'

export type DragTarget =
  | { kind: 'row'; groupId: string; index: number }
  | { kind: 'group'; groupId: string }
  | { kind: 'split'; side: DropSide }

export type TabDrag = {
  from: TabRef
  tab: EditorTab
  startIndex: number
  target: DragTarget | null
  overlay: Box | null
  marker: Box | null
  x: number
  y: number
}

export type ChangeAuthor = { threadId: string; title: string }

// The file on disk is no longer the one these unsaved edits started from. `gone` is a deleted file, `unreadable` one
// that is no longer text; neither has a text to compare with or take.
export type DiskChange = {
  kind: 'changed' | 'gone' | 'unreadable' | 'tooLarge'
  author: ChangeAuthor | null
  canMerge: boolean
  isComparing: boolean
  // Counts the saves that waited for an answer, so the choice comes to the front each time; Keep mine then saves.
  saves: number
}
