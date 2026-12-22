import { create } from 'zustand'

// When each finished sub-thread closes by itself, by thread id. Not persisted: it is worked out from the threads.
type AutoCloseStore = {
  closesAt: Readonly<Record<string, number>>
  setClosesAt: (closesAt: Record<string, number>) => void
}

const sameTimes = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, at]) => b[id] === at)

export const useAutoClose = create<AutoCloseStore>()((set) => ({
  closesAt: {},
  setClosesAt: (closesAt) => set((state) => (sameTimes(state.closesAt, closesAt) ? state : { closesAt }))
}))

export type ParentRemoval = { threadId: string; verb: 'delete' | 'archive' }

type ParentRemovalStore = { request: ParentRemoval | null; ask: (request: ParentRemoval) => void; close: () => void }

export const useParentRemoval = create<ParentRemovalStore>()((set) => ({
  request: null,
  ask: (request) => set({ request }),
  close: () => set({ request: null })
}))
