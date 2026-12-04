import { create } from 'zustand'

import { type DirEntry, ipc } from '@/lib/ipc'

type FilesStore = {
  children: Record<string, Array<DirEntry>>
  errors: Record<string, string>
  expanded: Record<string, boolean>
  loadDir: (path: string) => Promise<void>
  toggle: (path: string) => void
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
  collapseAll: () => set({ expanded: {} }),
  refreshLoaded: async () => {
    const { children, errors } = get()
    const paths = new Set([...Object.keys(children), ...Object.keys(errors)])
    await Promise.all(Array.from(paths, (path) => get().loadDir(path)))
  },
  reset: () => set({ children: {}, errors: {}, expanded: {} })
}))
