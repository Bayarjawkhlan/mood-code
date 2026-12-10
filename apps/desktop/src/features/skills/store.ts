import { create } from 'zustand'
import type { SkillAgent, SkillScan } from '@/lib/ipc'
import type { SkillTab } from './types'

type SkillsStore = {
  // The last scan stays on screen while the next one runs.
  scan: SkillScan | null
  isScanning: boolean
  tab: SkillTab
  agent: SkillAgent | null
  projectId: string | null
  query: string
  openSkillId: string | null
  isInstallOpen: boolean
  setScan: (scan: SkillScan) => void
  setScanning: (isScanning: boolean) => void
  setTab: (tab: SkillTab) => void
  setAgent: (agent: SkillAgent | null) => void
  setProjectId: (projectId: string | null) => void
  setQuery: (query: string) => void
  clearFilters: () => void
  openSkill: (openSkillId: string | null) => void
  setInstallOpen: (isInstallOpen: boolean) => void
}

export const useSkills = create<SkillsStore>()((set) => ({
  scan: null,
  isScanning: false,
  tab: 'all',
  agent: null,
  projectId: null,
  query: '',
  openSkillId: null,
  isInstallOpen: false,
  setScan: (scan) => set({ scan }),
  setScanning: (isScanning) => set({ isScanning }),
  setTab: (tab) => set({ tab }),
  setAgent: (agent) => set({ agent }),
  setProjectId: (projectId) => set({ projectId }),
  setQuery: (query) => set({ query }),
  clearFilters: () => set({ agent: null, projectId: null }),
  openSkill: (openSkillId) => set({ openSkillId }),
  setInstallOpen: (isInstallOpen) => set({ isInstallOpen })
}))
