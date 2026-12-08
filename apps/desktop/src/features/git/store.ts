import { create } from 'zustand'
import { useSourceControl } from '@/features/source-control/store'
import { ipc } from '@/lib/ipc'
import type { GhStatus, GitBranches, GitDiffSummary, GitStatus } from '@/lib/ipc'
import type { BranchGuard, CommitDraft, GitBusy } from './types'

type GitStore = {
  // The folder `status` was read from.
  root: string | null
  status: GitStatus | null
  summary: GitDiffSummary | null
  branches: GitBranches | null
  gh: GhStatus | null
  busy: GitBusy | null
  draft: CommitDraft | null
  guard: BranchGuard | null
  // Commit message box text per repository folder.
  messages: Record<string, string>
  refresh: (root: string | null) => Promise<void>
  loadOverview: (root: string) => Promise<void>
  loadGh: (options?: { force?: boolean }) => Promise<GhStatus>
  setBusy: (busy: GitBusy | null) => void
  setDraft: (draft: CommitDraft | null) => void
  setGuard: (guard: BranchGuard | null) => void
  setMessage: (root: string, message: string) => void
}

const NO_GH: GhStatus = { installed: false, authenticated: false }

export const useGit = create<GitStore>()((set, get) => ({
  root: null,
  status: null,
  summary: null,
  branches: null,
  gh: null,
  busy: null,
  draft: null,
  guard: null,
  messages: {},
  refresh: async (root) => {
    const tool = await useSourceControl.getState().loadGit()
    if (tool.type !== 'ready') {
      set({ root, status: null, summary: null, branches: null })
      return
    }
    if (!root) {
      set({ root: null, status: null, summary: null, branches: null })
      return
    }
    if (get().root !== root) set({ root, status: null, summary: null, branches: null })
    try {
      const status = await ipc.gitStatus(root)
      if (get().root === root) set({ status })
    } catch {
      if (get().root === root) set({ status: null })
    }
  },
  loadOverview: async (root) => {
    const [summary, branches] = await Promise.all([
      ipc.gitDiffSummary(root).catch(() => null),
      ipc.gitBranches(root).catch(() => null)
    ])
    if (get().root === root) set({ summary, branches })
  },
  loadGh: async (options) => {
    const known = get().gh
    if (known && !options?.force) return known
    const gh = await ipc.ghStatus().catch(() => NO_GH)
    set({ gh })
    return gh
  },
  setBusy: (busy) => set({ busy }),
  setDraft: (draft) => set({ draft }),
  setGuard: (guard) => set({ guard }),
  setMessage: (root, message) => set((state) => ({ messages: { ...state.messages, [root]: message } }))
}))
