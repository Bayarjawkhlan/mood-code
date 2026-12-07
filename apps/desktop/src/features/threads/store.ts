import { create } from 'zustand'

import type { DirGrantRequest, PendingApproval } from './types'

const NONE: Array<PendingApproval> = []

// Not persisted: a pending approval lives only as long as the CLI process that asked.
type ApprovalsStore = {
  byThread: Record<string, Array<PendingApproval>>
  add: (threadId: string, approval: PendingApproval) => void
  remove: (threadId: string, requestId: string) => void
  clear: (threadId: string) => void
}

export const useApprovals = create<ApprovalsStore>()((set) => ({
  byThread: {},
  add: (threadId, approval) =>
    set((state) => ({
      byThread: { ...state.byThread, [threadId]: [...(state.byThread[threadId] ?? NONE), approval] }
    })),
  remove: (threadId, requestId) =>
    set((state) => {
      const current = state.byThread[threadId]
      if (!current?.some((approval) => approval.requestId === requestId)) return state
      return {
        byThread: { ...state.byThread, [threadId]: current.filter((approval) => approval.requestId !== requestId) }
      }
    }),
  clear: (threadId) =>
    set((state) => {
      if (!state.byThread[threadId]?.length) return state
      return { byThread: { ...state.byThread, [threadId]: NONE } }
    })
}))

export const usePendingApprovals = (threadId: string) => useApprovals((state) => state.byThread[threadId] ?? NONE)

export const useNeedsApproval = (threadId: string) =>
  useApprovals((state) => (state.byThread[threadId]?.length ?? 0) > 0)

// Not persisted: one request per send that attaches folders outside the thread's root, answered in order.
type DirGrantsStore = {
  requests: Array<DirGrantRequest>
  ask: (dirs: Array<string>, withheld: Array<string>) => Promise<boolean>
  answer: (request: DirGrantRequest, granted: boolean) => void
}

export const useDirGrants = create<DirGrantsStore>()((set, get) => ({
  requests: [],
  ask: (dirs, withheld) =>
    new Promise<boolean>((resolve) => set((state) => ({ requests: [...state.requests, { dirs, withheld, resolve }] }))),
  answer: (request, granted) => {
    if (!get().requests.includes(request)) return
    set((state) => ({ requests: state.requests.filter((pending) => pending !== request) }))
    request.resolve(granted)
  }
}))
