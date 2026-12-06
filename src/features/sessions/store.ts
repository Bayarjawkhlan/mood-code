import { create } from 'zustand'

import type { PendingApproval } from './types'

const NONE: Array<PendingApproval> = []

// Not persisted: a pending approval lives only as long as the CLI process that asked.
type ApprovalsStore = {
  bySession: Record<string, Array<PendingApproval>>
  add: (sessionId: string, approval: PendingApproval) => void
  remove: (sessionId: string, requestId: string) => void
  clear: (sessionId: string) => void
}

export const useApprovals = create<ApprovalsStore>()((set) => ({
  bySession: {},
  add: (sessionId, approval) =>
    set((state) => ({
      bySession: { ...state.bySession, [sessionId]: [...(state.bySession[sessionId] ?? NONE), approval] }
    })),
  remove: (sessionId, requestId) =>
    set((state) => {
      const current = state.bySession[sessionId]
      if (!current?.some((approval) => approval.requestId === requestId)) return state
      return {
        bySession: { ...state.bySession, [sessionId]: current.filter((approval) => approval.requestId !== requestId) }
      }
    }),
  clear: (sessionId) =>
    set((state) => {
      if (!state.bySession[sessionId]?.length) return state
      return { bySession: { ...state.bySession, [sessionId]: NONE } }
    })
}))

export const usePendingApprovals = (sessionId: string) => useApprovals((state) => state.bySession[sessionId] ?? NONE)

export const useNeedsApproval = (sessionId: string) =>
  useApprovals((state) => (state.bySession[sessionId]?.length ?? 0) > 0)
