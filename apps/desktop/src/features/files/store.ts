import { create } from 'zustand'
import { listDirAt } from '@/features/environments/utils'
import type { DirEntry, MovedPath } from '@/lib/ipc'
import { isInside, keysOutside, movedKeys, movedPath } from './paths'
import type { FileClipboard, FileDraft, TreeSelection } from './types'

type FilesStore = {
  children: Record<string, Array<DirEntry>>
  errors: Record<string, string>
  expanded: Record<string, boolean>
  selection: TreeSelection | null
  draft: FileDraft | null
  renaming: string | null
  clipboard: FileClipboard | null
  // Items waiting for the user to confirm they go to the Trash.
  trashing: Array<string> | null
  // A path the tree expands to and scrolls into view once its row exists; kept across `reset`.
  revealing: string | null
  loadDir: (path: string) => Promise<void>
  toggle: (path: string) => void
  expand: (path: string) => void
  setSelection: (selection: TreeSelection | null) => void
  setDraft: (draft: FileDraft | null) => void
  setRenaming: (renaming: string | null) => void
  setClipboard: (clipboard: FileClipboard | null) => void
  setTrashing: (trashing: Array<string> | null) => void
  followMoves: (moves: ReadonlyArray<MovedPath>) => void
  forget: (paths: ReadonlyArray<string>) => void
  setRevealing: (revealing: string | null) => void
  collapseAll: () => void
  refreshLoaded: () => Promise<void>
  reset: () => void
}

const without = <T>(record: Record<string, T>, key: string) => {
  if (!(key in record)) return record
  const next = { ...record }
  delete next[key]
  return next
}

export const useFiles = create<FilesStore>()((set, get) => ({
  children: {},
  errors: {},
  expanded: {},
  selection: null,
  draft: null,
  renaming: null,
  clipboard: null,
  trashing: null,
  revealing: null,
  loadDir: async (path) => {
    try {
      const entries = await listDirAt(path)
      set((state) => ({ children: { ...state.children, [path]: entries }, errors: without(state.errors, path) }))
    } catch (error) {
      console.error('Could not list folder', path, error)
      set((state) => ({ children: without(state.children, path), errors: { ...state.errors, [path]: String(error) } }))
    }
  },
  toggle: (path) => {
    const isOpen = !get().expanded[path]
    set((state) => ({ expanded: { ...state.expanded, [path]: isOpen } }))
    if (isOpen && !get().children[path]) void get().loadDir(path)
  },
  expand: (path) => {
    if (!get().expanded[path]) set((state) => ({ expanded: { ...state.expanded, [path]: true } }))
    if (!get().children[path]) void get().loadDir(path)
  },
  setSelection: (selection) => set({ selection }),
  setDraft: (draft) => set({ draft }),
  setRenaming: (renaming) => set({ renaming }),
  setClipboard: (clipboard) => set({ clipboard }),
  setTrashing: (trashing) => set({ trashing }),
  followMoves: (moves) =>
    set((state) => ({
      children: movedKeys(state.children, moves),
      errors: movedKeys(state.errors, moves),
      expanded: movedKeys(state.expanded, moves),
      selection: state.selection && { ...state.selection, path: movedPath(state.selection.path, moves) },
      clipboard: state.clipboard && {
        ...state.clipboard,
        paths: state.clipboard.paths.map((path) => movedPath(path, moves))
      }
    })),
  forget: (paths) =>
    set((state) => {
      const isGone = (path: string) => paths.some((gone) => isInside(gone, path))
      const kept = state.clipboard?.paths.filter((path) => !isGone(path)) ?? []
      return {
        children: keysOutside(state.children, paths),
        errors: keysOutside(state.errors, paths),
        expanded: keysOutside(state.expanded, paths),
        selection: state.selection && isGone(state.selection.path) ? null : state.selection,
        clipboard: state.clipboard && kept.length > 0 ? { ...state.clipboard, paths: kept } : null
      }
    }),
  setRevealing: (revealing) => set({ revealing }),
  collapseAll: () => set({ expanded: {} }),
  refreshLoaded: async () => {
    const { children, errors } = get()
    const paths = new Set([...Object.keys(children), ...Object.keys(errors)])
    await Promise.all(Array.from(paths, (path) => get().loadDir(path)))
  },
  reset: () =>
    set({ children: {}, errors: {}, expanded: {}, selection: null, draft: null, renaming: null, trashing: null })
}))
