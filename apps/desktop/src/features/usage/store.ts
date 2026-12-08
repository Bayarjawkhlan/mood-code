import { create } from 'zustand'
import type { AgentKind, UsageRange } from '@/lib/ipc'
import { DEFAULT_RANGE } from './constants'
import type { Breakdown, DashboardLoad, UsageMode } from './types'

type UsageDashboardStore = {
  isOpen: boolean
  range: UsageRange
  provider: AgentKind | null
  mode: UsageMode
  breakdown: Breakdown
  load: DashboardLoad
  isRefreshing: boolean
  setOpen: (isOpen: boolean) => void
  setRange: (range: UsageRange) => void
  setProvider: (provider: AgentKind | null) => void
  setMode: (mode: UsageMode) => void
  setBreakdown: (breakdown: Breakdown) => void
  setLoad: (load: DashboardLoad) => void
  setRefreshing: (isRefreshing: boolean) => void
}

export const useUsageDashboard = create<UsageDashboardStore>()((set) => ({
  isOpen: false,
  range: DEFAULT_RANGE,
  provider: null,
  mode: 'cost',
  breakdown: 'model',
  load: { type: 'loading' },
  isRefreshing: false,
  setOpen: (isOpen) => set({ isOpen }),
  setRange: (range) => set({ range }),
  setProvider: (provider) => set({ provider }),
  setMode: (mode) => set({ mode }),
  setBreakdown: (breakdown) => set({ breakdown }),
  setLoad: (load) => set({ load }),
  setRefreshing: (isRefreshing) => set({ isRefreshing })
}))
