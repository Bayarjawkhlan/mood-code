import { create } from 'zustand'
import type { SkillScan } from '@/lib/ipc'

type SkillsStore = {
  // The last scan stays on screen while the next one runs.
  scan: SkillScan | null
  isScanning: boolean
  isInstallOpen: boolean
  setScan: (scan: SkillScan) => void
  setScanning: (isScanning: boolean) => void
  setInstallOpen: (isInstallOpen: boolean) => void
}

export const useSkills = create<SkillsStore>()((set) => ({
  scan: null,
  isScanning: false,
  isInstallOpen: false,
  setScan: (scan) => set({ scan }),
  setScanning: (isScanning) => set({ isScanning }),
  setInstallOpen: (isInstallOpen) => set({ isInstallOpen })
}))
