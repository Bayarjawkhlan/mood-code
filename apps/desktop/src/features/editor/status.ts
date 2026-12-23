import { create } from 'zustand'
import type { TextFormat } from '@/lib/ipc'

type Cursor = { line: number; column: number; selected: number; count: number }

export type StatusMenu = 'cursor' | 'lineEnding' | 'encoding' | 'language'

type StatusStore = {
  formats: Record<string, TextFormat>
  // By group, since two groups can show one file at different places.
  cursors: Record<string, Cursor>
  open: { groupId: string; menu: StatusMenu } | null
  setFormat: (docId: string, format: TextFormat) => void
  setCursor: (groupId: string, cursor: Cursor) => void
  setOpen: (open: StatusStore['open']) => void
}

// Apart from the editor store, since the cursor moves with every key and few parts of the window show it.
export const useStatus = create<StatusStore>()((set) => ({
  formats: {},
  cursors: {},
  open: null,
  setFormat: (docId, format) =>
    set((state) => (state.formats[docId] === format ? state : { formats: { ...state.formats, [docId]: format } })),
  setCursor: (groupId, cursor) => set((state) => ({ cursors: { ...state.cursors, [groupId]: cursor } })),
  setOpen: (open) => set({ open })
}))
