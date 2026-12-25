import { create } from 'zustand'
import type { TextFormat } from '@/lib/ipc'
import type { FileIndent } from './indentation'

type Cursor = { line: number; column: number; selected: number; count: number }

export type StatusMenu = 'cursor' | 'indent' | 'lineEnding' | 'encoding' | 'language' | 'suggestions'

type StatusStore = {
  formats: Record<string, TextFormat>
  indents: Record<string, FileIndent>
  // Open without colours, language help and wrapping; `cutFrom` is the whole size when only the first part shows.
  large: Record<string, { cutFrom: number | null } | undefined>
  // By group, since two groups can show one file at different places.
  cursors: Record<string, Cursor>
  open: { groupId: string; menu: StatusMenu } | null
  setFormat: (docId: string, format: TextFormat) => void
  setIndent: (docId: string, indent: FileIndent) => void
  setLarge: (docId: string, large: { cutFrom: number | null } | undefined) => void
  setCursor: (groupId: string, cursor: Cursor) => void
  setOpen: (open: StatusStore['open']) => void
}

// Apart from the editor store, since the cursor moves with every key and few parts of the window show it.
export const useStatus = create<StatusStore>()((set) => ({
  formats: {},
  indents: {},
  large: {},
  cursors: {},
  open: null,
  setFormat: (docId, format) =>
    set((state) => (state.formats[docId] === format ? state : { formats: { ...state.formats, [docId]: format } })),
  setIndent: (docId, indent) => set((state) => ({ indents: { ...state.indents, [docId]: indent } })),
  setLarge: (docId, large) => set((state) => ({ large: { ...state.large, [docId]: large } })),
  setCursor: (groupId, cursor) => set((state) => ({ cursors: { ...state.cursors, [groupId]: cursor } })),
  setOpen: (open) => set({ open })
}))
