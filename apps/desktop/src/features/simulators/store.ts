import { create } from 'zustand'

import type { SimPlatform, SimulatorTools } from '@/lib/ipc'

import type { DeviceAction, DeviceKey, DeviceList } from './types'

type SimulatorsStore = {
  tools: SimulatorTools | null
  lists: Record<SimPlatform, DeviceList>
  busy: Partial<Record<DeviceKey, DeviceAction>>
  isPickerOpen: boolean
  setTools: (tools: SimulatorTools) => void
  setList: (platform: SimPlatform, list: DeviceList) => void
  setBusy: (key: DeviceKey, action: DeviceAction | null) => void
  setPickerOpen: (isPickerOpen: boolean) => void
}

export const useSimulators = create<SimulatorsStore>()((set) => ({
  tools: null,
  lists: { ios: { type: 'loading' }, android: { type: 'loading' } },
  busy: {},
  isPickerOpen: false,
  setTools: (tools) => set({ tools }),
  setList: (platform, list) => set((state) => ({ lists: { ...state.lists, [platform]: list } })),
  setBusy: (key, action) =>
    set((state) => {
      const { [key]: _previous, ...rest } = state.busy
      return { busy: action === null ? rest : { ...rest, [key]: action } }
    }),
  setPickerOpen: (isPickerOpen) => set({ isPickerOpen })
}))
