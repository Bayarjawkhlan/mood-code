import { create } from 'zustand'
import type { GitConflicts } from '@/lib/ipc'
import type { Seen } from './conflicts'
import type { FileBase, HistoryList } from './types'

type GitEditorStore = {
  bases: Record<string, FileBase | undefined>
  // Files with the blame column.
  blamed: ReadonlySet<string>
  history: HistoryList | null
  // Counts up when the history should take the focus.
  historyFocus: number
  // The file Compare with… is open for.
  comparing: string | null
  // The files Git has conflicts in, relative to `root`.
  conflicts: (GitConflicts & { root: string }) | null
  // Conflicts left in the text on screen, by file, which may not be saved yet.
  onScreen: Record<string, Seen | undefined>
  setBase: (path: string, base: FileBase | undefined) => void
  setBlamed: (path: string, isOn: boolean) => void
  setHistory: (history: HistoryList | null) => void
  setComparing: (path: string | null) => void
}

export const useGitEditor = create<GitEditorStore>()((set) => ({
  bases: {},
  blamed: new Set(),
  history: null,
  historyFocus: 0,
  comparing: null,
  conflicts: null,
  onScreen: {},
  setBase: (path, base) =>
    set((state) => {
      const { [path]: _before, ...others } = state.bases
      return { bases: base ? { ...others, [path]: base } : others }
    }),
  setBlamed: (path, isOn) =>
    set((state) => {
      const blamed = new Set(state.blamed)
      if (isOn) blamed.add(path)
      else blamed.delete(path)
      return { blamed }
    }),
  setHistory: (history) => set({ history }),
  setComparing: (comparing) => set({ comparing })
}))
