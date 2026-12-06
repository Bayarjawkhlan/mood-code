import { create } from 'zustand'

import { baseName, joinPath } from '@/features/files/utils'
import { useSettings } from '@/features/settings/store'

import { MAX_CLOSED_TABS } from './constants'
import type { DiffTab, EditorTab } from './types'

type EditorStore = {
  tabs: Array<EditorTab>
  activeId: string | null
  activePath: string | null
  dirty: Record<string, boolean>
  closingId: string | null
  // Most recently closed last, for reopening.
  closed: Array<EditorTab>
  quickOpen: boolean
  openFile: (path: string) => void
  openDiff: (root: string, relativePath: string) => void
  closeTab: (id: string) => void
  closeAll: () => void
  reopenClosed: () => void
  setActive: (id: string) => void
  setDirty: (id: string, isDirty: boolean) => void
  setClosing: (id: string | null) => void
  setQuickOpen: (open: boolean) => void
  setDiffView: (id: string, view: Partial<Pick<DiffTab, 'mode' | 'hideWhitespace'>>) => void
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
  closed: [],
  quickOpen: false,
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
    const { diffLayout, diffHideWhitespace } = useSettings.getState()
    const tab: DiffTab = {
      kind: 'diff',
      id,
      path,
      name: baseName(path),
      root,
      relativePath,
      mode: diffLayout,
      hideWhitespace: diffHideWhitespace
    }
    set((state) => ({
      tabs: withTab(state.tabs, tab),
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
      const tab = state.tabs[index]
      const reopenable = state.closed.filter((item) => item.id !== id)
      const closed = tab ? [...reopenable, tab].slice(-MAX_CLOSED_TABS) : state.closed
      return { tabs, dirty, closingId, closed, activeId, activePath: pathOf(tabs, activeId) }
    })
  },
  reopenClosed: () => {
    set((state) => {
      const tab = state.closed.at(-1)
      if (!tab) return state
      const closed = state.closed.slice(0, -1)
      return { tabs: withTab(state.tabs, tab), closed, activeId: tab.id, activePath: tab.path }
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
  setDiffView: (id, view) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.kind === 'diff' && tab.id === id ? { ...tab, ...view } : tab))
    }))
}))
