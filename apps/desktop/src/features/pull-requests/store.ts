import { create } from 'zustand'
import type { PrRef } from '@/lib/ipc'
import type { BranchPullRequest } from './types'

type PullRequestsStore = {
  // null shows the list.
  detail: PrRef | null
  showDetail: (detail: PrRef | null) => void
}

export const usePullRequests = create<PullRequestsStore>()((set) => ({
  detail: null,
  showDetail: (detail) => set({ detail })
}))

type BranchPullRequestsStore = {
  // Keyed by checkout root and branch; null once looked up and none found.
  byBranch: Record<string, BranchPullRequest | null>
  setBranch: (key: string, pullRequest: BranchPullRequest | null) => void
}

export const useBranchPullRequests = create<BranchPullRequestsStore>()((set) => ({
  byBranch: {},
  setBranch: (key, pullRequest) => set((state) => ({ byBranch: { ...state.byBranch, [key]: pullRequest } }))
}))
