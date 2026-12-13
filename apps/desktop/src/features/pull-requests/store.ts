import { create } from 'zustand'
import type { PrRef } from '@/lib/ipc'

type PullRequestsStore = {
  // null shows the list.
  detail: PrRef | null
  showDetail: (detail: PrRef | null) => void
}

export const usePullRequests = create<PullRequestsStore>()((set) => ({
  detail: null,
  showDetail: (detail) => set({ detail })
}))
