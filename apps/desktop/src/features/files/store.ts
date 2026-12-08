import { create } from 'zustand'
import { ipc } from '@/lib/ipc'
import type { DirEntry } from '@/lib/ipc'
import type { FileDraft, TreeSelection } from './types'

type FilesStore = {
  children: Record<string, Array<DirEntry>>
  errors: Record<string, string>
  expanded: Record<string, boolean>
  selection: TreeSelection | null
  draft: FileDraft | null
  // A path the tree expands to and scrolls into view once its row exists; kept across `reset`.
  revealing: string | null
  loadDir: (path: string) => Promise<void>
  toggle: (path: string) => void
  expand: (path: string) => void
  setSelection: (selection: TreeSelection | null) => void
  setDraft: (draft: FileDraft | null) => void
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
  revealing: null,
  loadDir: async (path) => {
    try {
      const entries = await ipc.listDir(path)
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
  setRevealing: (revealing) => set({ revealing }),
  collapseAll: () => set({ expanded: {} }),
  refreshLoaded: async () => {
    const { children, errors } = get()
    const paths = new Set([...Object.keys(children), ...Object.keys(errors)])
    await Promise.all(Array.from(paths, (path) => get().loadDir(path)))
  },
  reset: () => set({ children: {}, errors: {}, expanded: {}, selection: null, draft: null })
}))
