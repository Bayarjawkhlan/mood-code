import { create } from 'zustand'
import type { ActivityTab, StopTarget } from './types'

type ActivityPanelStore = {
  // Null while the panel is closed.
  tab: ActivityTab | null
  // Bumped by Refresh so both tabs read again at once instead of on their next tick.
  refreshKey: number
  stopping: StopTarget | null
  open: (tab: ActivityTab) => void
  close: () => void
  refresh: () => void
  askStop: (target: StopTarget | null) => void
}

export const useActivityPanel = create<ActivityPanelStore>()((set) => ({
  tab: null,
  refreshKey: 0,
  stopping: null,
  open: (tab) => set({ tab }),
  close: () => set({ tab: null, stopping: null }),
  refresh: () => set((state) => ({ refreshKey: state.refreshKey + 1 })),
  askStop: (stopping) => set({ stopping })
}))
