import { create } from 'zustand'

import { useEditor } from '@/features/editor/store'

import { DEFAULT_EDITOR_WIDTH, DEFAULT_SIDEBAR_WIDTH } from './constants'
import type { EditorVisibility, TerminalPosition } from './types'
import { isEditorVisible } from './utils'

type LayoutStore = {
  sidebarOpen: boolean
  editorOpen: EditorVisibility
  terminalOpen: boolean
  terminalPosition: TerminalPosition
  sidebarWidth: number
  editorWidth: number
  toggleSidebar: () => void
  toggleEditor: () => void
  toggleTerminal: () => void
  setEditorOpen: (editorOpen: EditorVisibility) => void
  setTerminalPosition: (terminalPosition: TerminalPosition) => void
  setSidebarWidth: (sidebarWidth: number) => void
  setEditorWidth: (editorWidth: number) => void
}

export const useLayout = create<LayoutStore>()((set, get) => ({
  sidebarOpen: true,
  editorOpen: 'auto',
  terminalOpen: false,
  terminalPosition: 'bottom',
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  editorWidth: DEFAULT_EDITOR_WIDTH,
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  toggleEditor: () => {
    const isVisible = isEditorVisible(get().editorOpen, useEditor.getState().tabs.length)
    set({ editorOpen: isVisible ? 'hidden' : 'shown' })
  },
  toggleTerminal: () => set((state) => ({ terminalOpen: !state.terminalOpen })),
  setEditorOpen: (editorOpen) => set({ editorOpen }),
  setTerminalPosition: (terminalPosition) => set({ terminalPosition }),
  setSidebarWidth: (sidebarWidth) => set({ sidebarWidth: Math.round(sidebarWidth) }),
  setEditorWidth: (editorWidth) => set({ editorWidth: Math.round(editorWidth) })
}))
