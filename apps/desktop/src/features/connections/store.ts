import { create } from 'zustand'
import type { ConnectionService, ConnectionStatus } from '@/lib/ipc'

type ConnectionsStore = {
  // Null until Rust has answered once.
  statuses: ReadonlyArray<ConnectionStatus> | null
  setStatuses: (statuses: ReadonlyArray<ConnectionStatus>) => void
}

export const useConnections = create<ConnectionsStore>()((set) => ({
  statuses: null,
  setStatuses: (statuses) => set({ statuses })
}))

export const connectionOf = (statuses: ConnectionsStore['statuses'], service: ConnectionService) =>
  statuses?.find((status) => status.service === service) ?? null
