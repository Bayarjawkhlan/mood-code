import { create } from 'zustand'
import type { Bot } from '@/lib/ipc'
import type { BotSection } from './types'

type BotsStore = {
  bots: Array<Bot>
  isLoaded: boolean
  sections: Record<string, BotSection>
  isCreating: boolean
  editingId: string | null
  setBots: (bots: Array<Bot>) => void
  setSection: (botId: string, section: BotSection) => void
  setCreating: (isCreating: boolean) => void
  setEditing: (botId: string | null) => void
}

export const useBots = create<BotsStore>()((set) => ({
  bots: [],
  isLoaded: false,
  sections: {},
  isCreating: false,
  editingId: null,
  setBots: (bots) => set({ bots, isLoaded: true }),
  setSection: (botId, section) => set((state) => ({ sections: { ...state.sections, [botId]: section } })),
  setCreating: (isCreating) => set({ isCreating }),
  setEditing: (editingId) => set({ editingId })
}))
