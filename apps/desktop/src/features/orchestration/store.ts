import { create } from 'zustand'

// When each finished sub-thread closes by itself, by thread id. Not persisted: it is worked out from the threads.
// `heldId` is the one that would close too, but is open in front of the user.
type AutoClose = { closesAt: Readonly<Record<string, number>>; heldId: string | null }

type AutoCloseStore = AutoClose & { set: (next: AutoClose) => void }

const sameTimes = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, at]) => b[id] === at)

export const useAutoClose = create<AutoCloseStore>()((set) => ({
  closesAt: {},
  heldId: null,
  set: (next) =>
    set((state) => (state.heldId === next.heldId && sameTimes(state.closesAt, next.closesAt) ? state : next))
}))

export type ParentRemoval = { threadId: string; verb: 'delete' | 'archive' }

type ParentRemovalStore = { request: ParentRemoval | null; ask: (request: ParentRemoval) => void; close: () => void }

export const useParentRemoval = create<ParentRemovalStore>()((set) => ({
  request: null,
  ask: (request) => set({ request }),
  close: () => set({ request: null })
}))
