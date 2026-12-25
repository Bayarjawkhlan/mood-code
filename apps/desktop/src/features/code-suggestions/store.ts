import { create } from 'zustand'
import type { SuggestionKey } from '@/lib/ipc'
import { FRESH } from './rules'
import type { Health } from './types'

type CodeSuggestionsStore = {
  // Which providers have a key, never a key itself. Null until Rust has answered once.
  keys: ReadonlyArray<SuggestionKey> | null
  health: Health
  setKeys: (keys: ReadonlyArray<SuggestionKey>) => void
  setHealth: (change: (health: Health) => Health) => void
}

export const useCodeSuggestions = create<CodeSuggestionsStore>()((set) => ({
  keys: null,
  health: FRESH,
  setKeys: (keys) => set({ keys }),
  setHealth: (change) => set((state) => ({ health: change(state.health) }))
}))
