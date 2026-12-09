import { create } from 'zustand'
import { ipc } from '@/lib/ipc'
import type { RemoteStatus } from '@/lib/ipc'

// Not persisted: Rust owns remote.json; this mirrors `remote_status` for Settings → Devices.
type RemoteStore = {
  status: RemoteStatus | null
  error: string | null
  isAccessMenuOpen: boolean
  setStatus: (status: RemoteStatus) => void
  refresh: () => Promise<void>
  setAccessMenuOpen: (isAccessMenuOpen: boolean) => void
}

export const useRemote = create<RemoteStore>()((set) => ({
  status: null,
  error: null,
  isAccessMenuOpen: false,
  setStatus: (status) => set({ status, error: null }),
  refresh: async () => {
    try {
      set({ status: await ipc.remoteStatus(), error: null })
    } catch (error) {
      set({ error: String(error) })
    }
  },
  setAccessMenuOpen: (isAccessMenuOpen) => set({ isAccessMenuOpen })
}))
