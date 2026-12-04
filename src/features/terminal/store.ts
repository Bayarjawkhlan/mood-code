import { create } from 'zustand'

import type { TerminalTab } from './types'

type TerminalStore = {
  tabs: Array<TerminalTab>
  activeTabId: string | null
  addTab: (tab: TerminalTab) => void
  addPane: (tabId: string, paneId: string) => void
  removePane: (paneId: string) => void
  setActiveTab: (tabId: string) => void
  setActivePane: (tabId: string, paneId: string) => void
  renameTab: (tabId: string, title: string) => void
}

const neighbourId = (tabs: Array<TerminalTab>, removedIndex: number) =>
  (tabs[removedIndex] ?? tabs[removedIndex - 1] ?? null)?.id ?? null

export const useTerminals = create<TerminalStore>()((set) => ({
  tabs: [],
  activeTabId: null,
  addTab: (tab) => set((state) => ({ tabs: [...state.tabs, tab], activeTabId: tab.id })),
  addPane: (tabId, paneId) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === tabId ? { ...tab, paneIds: [...tab.paneIds, paneId], activePaneId: paneId } : tab
      )
    })),
  removePane: (paneId) =>
    set((state) => {
      const index = state.tabs.findIndex((tab) => tab.paneIds.includes(paneId))
      const tab = state.tabs[index]
      if (!tab) return state
      const paneIds = tab.paneIds.filter((id) => id !== paneId)
      const [firstPaneId] = paneIds
      if (firstPaneId !== undefined) {
        const activePaneId = tab.activePaneId === paneId ? firstPaneId : tab.activePaneId
        return {
          tabs: state.tabs.map((item) => (item === tab ? { ...tab, paneIds, activePaneId } : item))
        }
      }
      const tabs = state.tabs.filter((item) => item !== tab)
      const activeTabId = state.activeTabId === tab.id ? neighbourId(tabs, index) : state.activeTabId
      return { tabs, activeTabId }
    }),
  setActiveTab: (activeTabId) => set({ activeTabId }),
  setActivePane: (tabId, paneId) =>
    set((state) => {
      const tab = state.tabs.find((item) => item.id === tabId)
      if (!tab || tab.activePaneId === paneId) return state
      return {
        tabs: state.tabs.map((item) => (item === tab ? { ...tab, activePaneId: paneId } : item))
      }
    }),
  renameTab: (tabId, title) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, title } : tab))
    }))
}))
