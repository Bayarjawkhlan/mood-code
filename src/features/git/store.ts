import { create } from 'zustand'

import { type GitBranches, type GitDiffSummary, type GitNumstat, type GitStatus, type OpenTarget, ipc } from '@/lib/ipc'

import type { CommitDraft, GitAction } from './types'

type GitStore = {
  status: GitStatus | null
  numstat: GitNumstat | null
  summary: GitDiffSummary | null
  branches: GitBranches | null
  busy: GitAction | null
  draft: CommitDraft | null
  hasGh: boolean
  openTargets: Array<OpenTarget>
  toolsLoaded: boolean
  refresh: (root: string | null) => Promise<void>
  loadOverview: (root: string) => Promise<void>
  loadTools: () => Promise<void>
  setBusy: (busy: GitAction | null) => void
  setDraft: (draft: CommitDraft | null) => void
}

export const useGit = create<GitStore>()((set, get) => ({
  status: null,
  numstat: null,
  summary: null,
  branches: null,
  busy: null,
  draft: null,
  hasGh: false,
  openTargets: [],
  toolsLoaded: false,
  refresh: async (root) => {
    if (!root) {
      set({ status: null, numstat: null, summary: null, branches: null })
      return
    }
    try {
      const status = await ipc.gitStatus(root)
      const numstat = status.isRepo ? await ipc.gitNumstat(root) : null
      set({ status, numstat })
    } catch {
      set({ status: null, numstat: null })
    }
  },
  loadOverview: async (root) => {
    const [summary, branches] = await Promise.all([
      ipc.gitDiffSummary(root).catch(() => null),
      ipc.gitBranches(root).catch(() => null)
    ])
    set({ summary, branches })
  },
  loadTools: async () => {
    if (get().toolsLoaded) return
    const [hasGh, openTargets] = await Promise.all([
      ipc.ghAvailable().catch(() => false),
      ipc.openInTargets().catch(() => [])
    ])
    set({ hasGh, openTargets, toolsLoaded: true })
  },
  setBusy: (busy) => set({ busy }),
  setDraft: (draft) => set({ draft })
}))
