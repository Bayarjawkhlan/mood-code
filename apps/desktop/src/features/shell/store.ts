import { create } from 'zustand'
import type { RightSidebarTabId } from '@/features/right-sidebar/types'
import {
  DEFAULT_EDITOR_WIDTH,
  DEFAULT_RIGHT_SIDEBAR_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  DEFAULT_TERMINAL_HEIGHT
} from './constants'
import { steppedZoom } from './utils'

// While IDE view is on, it holds the right sidebar to put back when it turns off.
type IdeView = { rightSidebarOpen: boolean; rightSidebarTab: RightSidebarTabId }

type LayoutStore = {
  ideView: IdeView | null
  sidebarOpen: boolean
  rightSidebarOpen: boolean
  rightSidebarTab: RightSidebarTabId
  terminalOpen: boolean
  sidebarWidth: number
  editorWidth: number
  terminalHeight: number
  rightSidebarWidth: number
  zoom: number
  isFullscreen: boolean
  // The thread whose actions card has no room beside the chat, so the top bar offers it as a popover.
  threadCardOverflow: string | null
  toggleIdeView: () => void
  leaveIdeView: () => void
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
  setThreadCardOverflow: (threadId: string | null) => void
}

const leftIdeView = (state: LayoutStore, ideView: IdeView) => ({
  ideView: null,
  rightSidebarOpen: ideView.rightSidebarOpen,
  rightSidebarTab: ideView.rightSidebarOpen ? state.rightSidebarTab : ideView.rightSidebarTab
})

export const useLayout = create<LayoutStore>()((set) => ({
  ideView: null,
  sidebarOpen: true,
  rightSidebarOpen: false,
  rightSidebarTab: 'files',
  terminalOpen: false,
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  editorWidth: DEFAULT_EDITOR_WIDTH,
  terminalHeight: DEFAULT_TERMINAL_HEIGHT,
  rightSidebarWidth: DEFAULT_RIGHT_SIDEBAR_WIDTH,
  zoom: 1,
  isFullscreen: false,
  threadCardOverflow: null,
  toggleIdeView: () =>
    set((state) =>
      state.ideView
        ? leftIdeView(state, state.ideView)
        : {
            ideView: { rightSidebarOpen: state.rightSidebarOpen, rightSidebarTab: state.rightSidebarTab },
            rightSidebarOpen: true,
            rightSidebarTab: state.rightSidebarOpen ? state.rightSidebarTab : 'files'
          }
    ),
  leaveIdeView: () => set((state) => (state.ideView ? leftIdeView(state, state.ideView) : state)),
  // The threads sidebar is hidden in IDE view, so showing it leaves IDE view.
  toggleSidebar: () =>
    set((state) =>
      state.ideView ? { ...leftIdeView(state, state.ideView), sidebarOpen: true } : { sidebarOpen: !state.sidebarOpen }
    ),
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
  setThreadCardOverflow: (threadCardOverflow) => set({ threadCardOverflow })
}))
