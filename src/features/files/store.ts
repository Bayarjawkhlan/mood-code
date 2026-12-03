import { create } from 'zustand'

import { type DirEntry, ipc } from '@/lib/ipc'

type FilesStore = {
  children: Record<string, Array<DirEntry>>
  expanded: Record<string, boolean>
  loadDir: (path: string) => Promise<void>
  toggle: (path: string) => void
  collapseAll: () => void
  refreshLoaded: () => Promise<void>
  reset: () => void
}

export const useFiles = create<FilesStore>()((set, get) => ({
  children: {},
  expanded: {},
  loadDir: async (path) => {
    try {
      const entries = await ipc.listDir(path)
      set((state) => ({ children: { ...state.children, [path]: entries } }))
    } catch (error) {
      console.error('Could not list folder', path, error)
    }
  },
  toggle: (path) => {
    const isOpen = !get().expanded[path]
    set((state) => ({ expanded: { ...state.expanded, [path]: isOpen } }))
    if (isOpen && !get().children[path]) void get().loadDir(path)
  },
  collapseAll: () => set({ expanded: {} }),
  refreshLoaded: async () => {
    await Promise.all(Object.keys(get().children).map((path) => get().loadDir(path)))
  },
  reset: () => set({ children: {}, expanded: {} })
}))
