import { create } from 'zustand'
import type { PrRef } from '@/lib/ipc'

type PullRequestsStore = {
  isOpen: boolean
  // null shows the list.
  detail: PrRef | null
  open: (detail: PrRef | null) => void
  showDetail: (detail: PrRef | null) => void
  close: () => void
}

export const usePullRequests = create<PullRequestsStore>()((set) => ({
  isOpen: false,
  detail: null,
  open: (detail) => set({ isOpen: true, detail }),
  showDetail: (detail) => set({ detail }),
  close: () => set({ isOpen: false, detail: null })
}))
