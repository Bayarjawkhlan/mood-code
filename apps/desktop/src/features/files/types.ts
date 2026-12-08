import type { GitChange } from '@/features/git/types'
import type { DirEntry } from '@/lib/ipc'

export type TreeRow = {
  entry: DirEntry
  depth: number
  parentIndex: number
  lastDescendantIndex: number
  isOpen: boolean
  isIgnored: boolean
}

export type StickyRow = { index: number; top: number }

export type GitDecorations = {
  files: Map<string, GitChange>
  folders: Map<string, GitChange>
}

export type FileDraft = { parent: string; kind: 'file' | 'dir' }

export type TreeSelection = { path: string; activePath: string | null }

export type FileClipboard = { mode: 'copy' | 'cut'; paths: Array<string> }

export type TreeItem = { root: string; path: string; isDir: boolean }
