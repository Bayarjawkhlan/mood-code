import { create } from 'zustand'
import type { ProjectId } from '@/features/workspace/types'
import type { StartWarning } from './engine'
import type { Job } from './types'

export type JobAsk =
  // The job is in the queue already, and is not started while this is open. `before` is what Escape brings back.
  | { kind: 'queue'; jobId: string; before: Job }
  | { kind: 'start'; jobId: string; warnings: Array<StartWarning> }
  | {
      kind: 'giveUp' | 'finish' | 'close' | 'reopen' | 'returnPlan'
      jobId: string
    }

type JobDialogsStore = {
  ask: JobAsk | null
  // Text pasted or typed that holds more than one job, offered as a list.
  pasted: { text: string } | null
  isBreakingDown: boolean
  areRecipesOpen: boolean
  // The project whose check command is being picked.
  checkFor: ProjectId | null
  // Until the next start of the app; the job's own card goes on saying that nothing was checked.
  isCheckNoticeHidden: boolean
  setAsk: (ask: JobAsk | null) => void
  setPasted: (pasted: { text: string } | null) => void
  setBreakingDown: (isBreakingDown: boolean) => void
  setRecipesOpen: (areRecipesOpen: boolean) => void
  setCheckFor: (checkFor: ProjectId | null) => void
  hideCheckNotice: () => void
}

export const useJobDialogs = create<JobDialogsStore>()((set) => ({
  ask: null,
  pasted: null,
  isBreakingDown: false,
  areRecipesOpen: false,
  checkFor: null,
  isCheckNoticeHidden: false,
  setAsk: (ask) => set({ ask }),
  setPasted: (pasted) => set({ pasted }),
  setBreakingDown: (isBreakingDown) => set({ isBreakingDown }),
  setRecipesOpen: (areRecipesOpen) => set({ areRecipesOpen }),
  setCheckFor: (checkFor) => set({ checkFor }),
  hideCheckNotice: () => set({ isCheckNoticeHidden: true })
}))
