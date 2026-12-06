import { create } from 'zustand'

import { baseName, joinPath } from '@/features/files/utils'

import type { DiffMode, EditorTab } from './types'

type EditorStore = {
  tabs: Array<EditorTab>
  activeId: string | null
  activePath: string | null
  dirty: Record<string, boolean>
  closingId: string | null
  quickOpen: boolean
  diffMode: DiffMode
  openFile: (path: string) => void
  openDiff: (root: string, relativePath: string) => void
  closeTab: (id: string) => void
  closeAll: () => void
  setActive: (id: string) => void
  setDirty: (id: string, isDirty: boolean) => void
  setClosing: (id: string | null) => void
  setQuickOpen: (open: boolean) => void
  setDiffMode: (mode: DiffMode) => void
}

const pathOf = (tabs: Array<EditorTab>, id: string | null) => tabs.find((tab) => tab.id === id)?.path ?? null

const withTab = (tabs: Array<EditorTab>, tab: EditorTab) =>
  tabs.some((item) => item.id === tab.id) ? tabs : [...tabs, tab]

export const useEditor = create<EditorStore>()((set) => ({
  tabs: [],
  activeId: null,
  activePath: null,
  dirty: {},
  closingId: null,
  quickOpen: false,
  diffMode: 'split',
  openFile: (path) => {
    set((state) => ({
      tabs: withTab(state.tabs, { kind: 'file', id: path, path, name: baseName(path) }),
      activeId: path,
      activePath: path
    }))
  },
  openDiff: (root, relativePath) => {
    const path = joinPath(root, relativePath)
    const id = `diff:${path}`
    set((state) => ({
      tabs: withTab(state.tabs, { kind: 'diff', id, path, name: baseName(path), root, relativePath }),
      activeId: id,
      activePath: path
    }))
  },
  closeTab: (id) => {
    set((state) => {
      const index = state.tabs.findIndex((tab) => tab.id === id)
      const tabs = state.tabs.filter((tab) => tab.id !== id)
      const neighbour = tabs[Math.min(index, tabs.length - 1)]
      const { [id]: _closed, ...dirty } = state.dirty
      const activeId = state.activeId === id ? (neighbour?.id ?? null) : state.activeId
      const closingId = state.closingId === id ? null : state.closingId
      return { tabs, dirty, closingId, activeId, activePath: pathOf(tabs, activeId) }
    })
  },
  closeAll: () => {
    set({ tabs: [], activeId: null, activePath: null, dirty: {}, closingId: null })
  },
  setActive: (activeId) => set((state) => ({ activeId, activePath: pathOf(state.tabs, activeId) })),
  setDirty: (id, isDirty) =>
    set((state) => (state.dirty[id] === isDirty ? state : { dirty: { ...state.dirty, [id]: isDirty } })),
  setClosing: (closingId) => set({ closingId }),
  setQuickOpen: (quickOpen) => set({ quickOpen }),
  setDiffMode: (diffMode) => set({ diffMode })
}))
