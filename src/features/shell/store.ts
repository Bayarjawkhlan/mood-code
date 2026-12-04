import { create } from 'zustand'

import { useEditor } from '@/features/editor/store'

import {
  DEFAULT_EDITOR_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  DEFAULT_TERMINAL_HEIGHT,
  DEFAULT_TERMINAL_WIDTH
} from './constants'
import type { EditorVisibility, TerminalPosition } from './types'
import { isEditorVisible } from './utils'

type LayoutStore = {
  sidebarOpen: boolean
  editorOpen: EditorVisibility
  terminalOpen: boolean
  terminalPosition: TerminalPosition
  sidebarWidth: number
  editorWidth: number
  terminalHeight: number
  terminalWidth: number
  toggleSidebar: () => void
  toggleEditor: () => void
  toggleTerminal: () => void
  setEditorOpen: (editorOpen: EditorVisibility) => void
  setTerminalOpen: (terminalOpen: boolean) => void
  setTerminalPosition: (terminalPosition: TerminalPosition) => void
  setSidebarWidth: (sidebarWidth: number) => void
  setEditorWidth: (editorWidth: number) => void
  setTerminalHeight: (terminalHeight: number) => void
  setTerminalWidth: (terminalWidth: number) => void
}

export const useLayout = create<LayoutStore>()((set, get) => ({
  sidebarOpen: true,
  editorOpen: 'auto',
  terminalOpen: false,
  terminalPosition: 'bottom',
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  editorWidth: DEFAULT_EDITOR_WIDTH,
  terminalHeight: DEFAULT_TERMINAL_HEIGHT,
  terminalWidth: DEFAULT_TERMINAL_WIDTH,
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  toggleEditor: () => {
    const isVisible = isEditorVisible(get().editorOpen, useEditor.getState().tabs.length)
    set({ editorOpen: isVisible ? 'hidden' : 'shown' })
  },
  toggleTerminal: () => set((state) => ({ terminalOpen: !state.terminalOpen })),
  setEditorOpen: (editorOpen) => set({ editorOpen }),
  setTerminalOpen: (terminalOpen) => set({ terminalOpen }),
  setTerminalPosition: (terminalPosition) => set({ terminalPosition }),
  setSidebarWidth: (sidebarWidth) => set({ sidebarWidth: Math.round(sidebarWidth) }),
  setEditorWidth: (editorWidth) => set({ editorWidth: Math.round(editorWidth) }),
  setTerminalHeight: (terminalHeight) => set({ terminalHeight: Math.round(terminalHeight) }),
  setTerminalWidth: (terminalWidth) => set({ terminalWidth: Math.round(terminalWidth) })
}))
