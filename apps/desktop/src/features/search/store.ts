import { create } from 'zustand'

import type { SearchFile } from '@/lib/ipc'

import type { SearchOptions, SearchStatus, SearchToggleId } from './types'

type SearchStore = {
  query: string
  options: SearchOptions
  showFilters: boolean
  include: string
  exclude: string
  pendingFocus: boolean
  searchId: number
  searchedKey: string | null
  status: SearchStatus
  files: Array<SearchFile>
  limited: boolean
  error: string | null
  setQuery: (query: string) => void
  toggleOption: (id: SearchToggleId) => void
  setShowFilters: (showFilters: boolean) => void
  setInclude: (include: string) => void
  setExclude: (exclude: string) => void
  requestFocus: (prefill: string | null) => void
  clearFocusRequest: () => void
}

export const useSearch = create<SearchStore>()((set) => ({
  query: '',
  options: { matchCase: false, wholeWord: false, isRegex: false },
  showFilters: false,
  include: '',
  exclude: '',
  pendingFocus: false,
  searchId: 0,
  searchedKey: null,
  status: 'idle',
  files: [],
  limited: false,
  error: null,
  setQuery: (query) => set({ query }),
  toggleOption: (id) => set((state) => ({ options: { ...state.options, [id]: !state.options[id] } })),
  setShowFilters: (showFilters) => set({ showFilters }),
  setInclude: (include) => set({ include }),
  setExclude: (exclude) => set({ exclude }),
  requestFocus: (prefill) => set(prefill === null ? { pendingFocus: true } : { pendingFocus: true, query: prefill }),
  clearFocusRequest: () => set({ pendingFocus: false })
}))
