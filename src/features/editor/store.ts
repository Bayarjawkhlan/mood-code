import { create } from 'zustand'

import { baseName } from '@/features/files/utils'
import { useLayout } from '@/features/shell/store'

export type EditorTab = { path: string; name: string }

type EditorStore = {
  tabs: Array<EditorTab>
  activePath: string | null
  dirty: Record<string, boolean>
  quickOpen: boolean
  openFile: (path: string) => void
  closeTab: (path: string) => void
  closeAll: () => void
  setActive: (path: string) => void
  setDirty: (path: string, isDirty: boolean) => void
  setQuickOpen: (open: boolean) => void
}

export const useEditor = create<EditorStore>()((set, get) => ({
  tabs: [],
  activePath: null,
  dirty: {},
  quickOpen: false,
  openFile: (path) => {
    set((state) => ({
      tabs: state.tabs.some((tab) => tab.path === path) ? state.tabs : [...state.tabs, { path, name: baseName(path) }],
      activePath: path
    }))
    useLayout.getState().setEditorOpen('auto')
  },
  closeTab: (path) => {
    set((state) => {
      const index = state.tabs.findIndex((tab) => tab.path === path)
      const tabs = state.tabs.filter((tab) => tab.path !== path)
      const neighbour = tabs[Math.min(index, tabs.length - 1)]
      const { [path]: _closed, ...dirty } = state.dirty
      return { tabs, dirty, activePath: state.activePath === path ? (neighbour?.path ?? null) : state.activePath }
    })
    if (get().tabs.length === 0) useLayout.getState().setEditorOpen('auto')
  },
  closeAll: () => {
    set({ tabs: [], activePath: null, dirty: {} })
    useLayout.getState().setEditorOpen('auto')
  },
  setActive: (activePath) => set({ activePath }),
  setDirty: (path, isDirty) =>
    set((state) => (state.dirty[path] === isDirty ? state : { dirty: { ...state.dirty, [path]: isDirty } })),
  setQuickOpen: (quickOpen) => set({ quickOpen })
}))
