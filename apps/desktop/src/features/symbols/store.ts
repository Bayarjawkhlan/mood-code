import type { Text } from '@codemirror/state'
import { create } from 'zustand'
import type { CodeSymbol } from './types'

type FileSymbols = { doc: Text; symbols: ReadonlyArray<CodeSymbol> }

type SymbolsStore = {
  // Only files some editor shows.
  byPath: Record<string, FileSymbols>
  // Parts of the outline that are folded, by path and symbol.
  folded: ReadonlySet<string>
  filter: string
  setSymbols: (path: string, symbols: FileSymbols | null) => void
  setFolded: (folded: ReadonlySet<string>) => void
  setFilter: (filter: string) => void
}

export const useSymbols = create<SymbolsStore>()((set) => ({
  byPath: {},
  folded: new Set(),
  filter: '',
  setSymbols: (path, symbols) =>
    set((state) => {
      const { [path]: before, ...others } = state.byPath
      if (!symbols) return before ? { byPath: others } : state
      return { byPath: { ...others, [path]: symbols } }
    }),
  setFolded: (folded) => set({ folded }),
  setFilter: (filter) => set({ filter })
}))
