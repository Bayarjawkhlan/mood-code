import { create } from 'zustand'
import type { ServerState } from './types'

type LanguageServerStore = {
  // Keyed by connection key: a server and its project root.
  servers: Record<string, ServerState>
  // Connections whose editor notice was closed: it shows once per run, and again after Restart server.
  dismissed: Array<string>
  setServer: (root: string, state: ServerState | null) => void
  dismissNotice: (root: string) => void
  undismissNotice: (root: string) => void
}

export const useLanguageServers = create<LanguageServerStore>()((set) => ({
  servers: {},
  dismissed: [],
  setServer: (root, state) =>
    set((current) => {
      const { [root]: _removed, ...rest } = current.servers
      return { servers: state ? { ...rest, [root]: state } : rest }
    }),
  dismissNotice: (root) => set((current) => ({ dismissed: [...current.dismissed, root] })),
  undismissNotice: (root) => set((current) => ({ dismissed: current.dismissed.filter((item) => item !== root) }))
}))
