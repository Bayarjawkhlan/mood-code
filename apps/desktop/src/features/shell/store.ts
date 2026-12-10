import { create } from 'zustand'
import type { RightSidebarTabId } from '@/features/right-sidebar/types'
import type { IdeSidebarSide } from '@/features/settings/types'
import {
  DEFAULT_EDITOR_WIDTH,
  DEFAULT_RIGHT_SIDEBAR_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  DEFAULT_TERMINAL_HEIGHT
} from './constants'
import type { WorkspacePageId } from './types'
import { steppedZoom } from './utils'

type LayoutStore = {
  // Workspace and Inbox share the splits and differ only in the left sidebar, so they are state, not routes.
  workspacePage: WorkspacePageId
  sidebarOpen: boolean
  rightSidebarOpen: boolean
  rightSidebarTab: RightSidebarTabId
  // An IDE window's own side once moved; until then it follows the setting.
  ideSidebarSide: IdeSidebarSide | null
  terminalOpen: boolean
  sidebarWidth: number
  editorWidth: number
  terminalHeight: number
  rightSidebarWidth: number
  zoom: number
  isFullscreen: boolean
  // Threads whose actions card has no room beside the chat, so their split header offers it as a popover.
  threadCardOverflow: ReadonlyArray<string>
  setWorkspacePage: (workspacePage: WorkspacePageId) => void
  toggleSidebar: () => void
  toggleRightSidebar: () => void
  showRightSidebar: (tab?: RightSidebarTabId) => void
  setRightSidebarTab: (tab: RightSidebarTabId) => void
  toggleTerminal: () => void
  setTerminalOpen: (terminalOpen: boolean) => void
  setSidebarWidth: (sidebarWidth: number) => void
  setEditorWidth: (editorWidth: number) => void
  setTerminalHeight: (terminalHeight: number) => void
  setRightSidebarWidth: (rightSidebarWidth: number) => void
  zoomBy: (steps: number) => void
  resetZoom: () => void
  setFullscreen: (isFullscreen: boolean) => void
  setThreadCardOverflow: (threadId: string, isOverflowing: boolean) => void
}

export const useLayout = create<LayoutStore>()((set) => ({
  workspacePage: 'workspace',
  sidebarOpen: true,
  rightSidebarOpen: false,
  rightSidebarTab: 'files',
  ideSidebarSide: null,
  terminalOpen: false,
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  editorWidth: DEFAULT_EDITOR_WIDTH,
  terminalHeight: DEFAULT_TERMINAL_HEIGHT,
  rightSidebarWidth: DEFAULT_RIGHT_SIDEBAR_WIDTH,
  zoom: 1,
  isFullscreen: false,
  threadCardOverflow: [],
  setWorkspacePage: (workspacePage) => set({ workspacePage, sidebarOpen: true }),
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  toggleRightSidebar: () => set((state) => ({ rightSidebarOpen: !state.rightSidebarOpen })),
  showRightSidebar: (tab) =>
    set((state) => ({ rightSidebarOpen: true, rightSidebarTab: tab ?? state.rightSidebarTab })),
  setRightSidebarTab: (rightSidebarTab) => set({ rightSidebarTab }),
  toggleTerminal: () =>
    set((state) => (state.terminalOpen ? { terminalOpen: false } : { terminalOpen: true, rightSidebarOpen: true })),
  setTerminalOpen: (terminalOpen) => set(terminalOpen ? { terminalOpen, rightSidebarOpen: true } : { terminalOpen }),
  setSidebarWidth: (sidebarWidth) => set({ sidebarWidth: Math.round(sidebarWidth) }),
  setEditorWidth: (editorWidth) => set({ editorWidth: Math.round(editorWidth) }),
  setTerminalHeight: (terminalHeight) => set({ terminalHeight: Math.round(terminalHeight) }),
  setRightSidebarWidth: (rightSidebarWidth) => set({ rightSidebarWidth: Math.round(rightSidebarWidth) }),
  zoomBy: (steps) => set((state) => ({ zoom: steppedZoom(state.zoom, steps) })),
  resetZoom: () => set({ zoom: 1 }),
  setFullscreen: (isFullscreen) => set({ isFullscreen }),
  setThreadCardOverflow: (threadId, isOverflowing) =>
    set((state) => ({
      threadCardOverflow: isOverflowing
        ? [...state.threadCardOverflow.filter((id) => id !== threadId), threadId]
        : state.threadCardOverflow.filter((id) => id !== threadId)
    }))
}))
