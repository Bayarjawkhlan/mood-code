import { create } from 'zustand'
import { ipc } from '@/lib/ipc'
import type { RemoteStatus } from '@/lib/ipc'

// Not persisted: Rust owns remote.json; this mirrors `remote_status` for Settings → Devices.
type RemoteStore = {
  status: RemoteStatus | null
  error: string | null
  setStatus: (status: RemoteStatus) => void
  refresh: () => Promise<void>
}

export const useRemote = create<RemoteStore>()((set) => ({
  status: null,
  error: null,
  setStatus: (status) => set({ status, error: null }),
  refresh: async () => {
    try {
      set({ status: await ipc.remoteStatus(), error: null })
    } catch (error) {
      set({ error: String(error) })
    }
  }
}))
