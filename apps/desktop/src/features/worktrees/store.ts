import { create } from 'zustand'
import type { WorktreeRequest } from './types'

type WorktreeDialogStore = {
  request: WorktreeRequest | null
  open: (request: WorktreeRequest) => void
  close: () => void
}

export const useWorktreeDialog = create<WorktreeDialogStore>()((set) => ({
  request: null,
  open: (request) => set({ request }),
  close: () => set({ request: null })
}))
