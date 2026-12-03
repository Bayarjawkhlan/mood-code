import { create } from 'zustand'

import { type GitStatus, ipc } from '@/lib/ipc'

type GitStore = {
  status: GitStatus | null
  refresh: (root: string | null) => Promise<void>
}

export const useGit = create<GitStore>()((set) => ({
  status: null,
  refresh: async (root) => {
    if (!root) {
      set({ status: null })
      return
    }
    try {
      set({ status: await ipc.gitStatus(root) })
    } catch {
      set({ status: null })
    }
  }
}))
