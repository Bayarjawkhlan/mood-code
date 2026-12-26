import { create } from 'zustand'
import type { CloseTarget, ProjectTerminalTab, TerminalTab } from './types'

type TerminalStore = {
  tabs: Array<ProjectTerminalTab>
  activeTabId: string | null
  shownKey: string | null
  activeByKey: Record<string, string>
  // A busy shell waiting for the user to confirm it may be closed.
  confirmClose: CloseTarget | null
  addTab: (tab: TerminalTab, cwdKey?: string | null) => void
  addPane: (tabId: string, paneId: string) => void
  removePane: (paneId: string) => void
  setActiveTab: (tabId: string) => void
  revealTab: (tabId: string) => void
  setActivePane: (tabId: string, paneId: string) => void
  renameTab: (tabId: string, customTitle: string | null) => void
  moveTabs: (tabIds: ReadonlyArray<string>, cwdKey: string | null) => void
  showKey: (key: string | null) => void
  setConfirmClose: (target: CloseTarget | null) => void
}

const slot = (key: string | null) => key ?? ''

const neighbourId = (tabs: Array<ProjectTerminalTab>, removedIndex: number, key: string | null) => {
  const before = tabs.slice(0, removedIndex).filter((tab) => tab.cwdKey === key)
  const after = tabs.slice(removedIndex).filter((tab) => tab.cwdKey === key)
  return (after[0] ?? before.at(-1) ?? null)?.id ?? null
}

export const useTerminals = create<TerminalStore>()((set) => ({
  tabs: [],
  activeTabId: null,
  shownKey: null,
  activeByKey: {},
  confirmClose: null,
  addTab: (tab, cwdKey) =>
    set((state) => {
      const key = cwdKey === undefined ? state.shownKey : cwdKey
      const tabs = [...state.tabs, { ...tab, cwdKey: key }]
      if (key === state.shownKey) return { tabs, activeTabId: tab.id }
      return { tabs, activeByKey: { ...state.activeByKey, [slot(key)]: tab.id } }
    }),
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
      const activeTabId = state.activeTabId === tab.id ? neighbourId(tabs, index, state.shownKey) : state.activeTabId
      const { [slot(tab.cwdKey)]: remembered, ...rest } = state.activeByKey
      return { tabs, activeTabId, activeByKey: remembered === tab.id ? rest : state.activeByKey }
    }),
  setActiveTab: (activeTabId) => set({ activeTabId }),
  revealTab: (tabId) =>
    set((state) => {
      const tab = state.tabs.find((item) => item.id === tabId)
      if (!tab) return state
      if (tab.cwdKey === state.shownKey) return { activeTabId: tabId }
      return { activeByKey: { ...state.activeByKey, [slot(tab.cwdKey)]: tabId } }
    }),
  setActivePane: (tabId, paneId) =>
    set((state) => {
      const tab = state.tabs.find((item) => item.id === tabId)
      if (!tab || tab.activePaneId === paneId) return state
      return {
        tabs: state.tabs.map((item) => (item === tab ? { ...tab, activePaneId: paneId } : item))
      }
    }),
  renameTab: (tabId, customTitle) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, customTitle } : tab))
    })),
  moveTabs: (tabIds, cwdKey) =>
    set((state) => ({ tabs: state.tabs.map((tab) => (tabIds.includes(tab.id) ? { ...tab, cwdKey } : tab)) })),
  showKey: (key) =>
    set((state) => {
      if (key === state.shownKey) return state
      const activeByKey =
        state.activeTabId === null
          ? state.activeByKey
          : { ...state.activeByKey, [slot(state.shownKey)]: state.activeTabId }
      const visible = state.tabs.filter((tab) => tab.cwdKey === key)
      const remembered = visible.find((tab) => tab.id === activeByKey[slot(key)])
      return { shownKey: key, activeByKey, activeTabId: (remembered ?? visible.at(-1) ?? null)?.id ?? null }
    }),
  setConfirmClose: (confirmClose) => set({ confirmClose })
}))
