import { create } from 'zustand'
import type { ProjectId } from '@/features/workspace/types'
import type { StartWarning } from './engine'
import type { Job, Night } from './types'

export type JobAsk =
  // The job is in the queue already, and is not started while this is open. `before` is what Escape brings back.
  | { kind: 'queue'; jobId: string; before: Job }
  | { kind: 'start'; jobId: string; warnings: Array<StartWarning> }
  | {
      kind: 'giveUp' | 'finish' | 'settle' | 'close' | 'reopen' | 'returnPlan'
      jobId: string
    }

export type LandAsk =
  | { kind: 'job'; jobId: string }
  | { kind: 'all'; projectId: ProjectId }
  | { kind: 'night'; night: Night }
  | { kind: 'rules'; projectId: ProjectId }

type JobDialogsStore = {
  ask: JobAsk | null
  landAsk: LandAsk | null
  isWide: boolean
  // The job whose change is read file by file, and the file to begin with.
  reading: { jobId: string; path: string | null } | null
  // Text pasted or typed that holds more than one job, offered as a list.
  pasted: { text: string } | null
  isBreakingDown: boolean
  areRecipesOpen: boolean
  // The project whose check command is being picked.
  checkFor: ProjectId | null
  // Until the next start of the app; the job's own card goes on saying that nothing was checked.
  isCheckNoticeHidden: boolean
  setAsk: (ask: JobAsk | null) => void
  setLandAsk: (landAsk: LandAsk | null) => void
  setWide: (isWide: boolean) => void
  setReading: (reading: JobDialogsStore['reading']) => void
  setPasted: (pasted: { text: string } | null) => void
  setBreakingDown: (isBreakingDown: boolean) => void
  setRecipesOpen: (areRecipesOpen: boolean) => void
  setCheckFor: (checkFor: ProjectId | null) => void
  hideCheckNotice: () => void
}

export const useJobDialogs = create<JobDialogsStore>()((set) => ({
  ask: null,
  landAsk: null,
  isWide: false,
  reading: null,
  pasted: null,
  isBreakingDown: false,
  areRecipesOpen: false,
  checkFor: null,
  isCheckNoticeHidden: false,
  setAsk: (ask) => set({ ask }),
  setLandAsk: (landAsk) => set({ landAsk }),
  setWide: (isWide) => set({ isWide }),
  setReading: (reading) => set({ reading }),
  setPasted: (pasted) => set({ pasted }),
  setBreakingDown: (isBreakingDown) => set({ isBreakingDown }),
  setRecipesOpen: (areRecipesOpen) => set({ areRecipesOpen }),
  setCheckFor: (checkFor) => set({ checkFor }),
  hideCheckNotice: () => set({ isCheckNoticeHidden: true })
}))
