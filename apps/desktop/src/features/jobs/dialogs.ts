import { create } from 'zustand'
import type { StartWarning } from './engine'
import type { Job } from './types'

export type JobAsk =
  // The job is in the queue already, and is not started while this is open. `before` is what Escape brings back.
  | { kind: 'queue'; jobId: string; before: Job }
  | { kind: 'start'; jobId: string; warnings: Array<StartWarning> }
  | { kind: 'giveUp' | 'finish' | 'close' | 'reopen'; jobId: string }

type JobDialogsStore = {
  ask: JobAsk | null
  // Text pasted or typed that holds more than one job, offered as a list.
  pasted: { text: string } | null
  setAsk: (ask: JobAsk | null) => void
  setPasted: (pasted: { text: string } | null) => void
}

export const useJobDialogs = create<JobDialogsStore>()((set) => ({
  ask: null,
  pasted: null,
  setAsk: (ask) => set({ ask }),
  setPasted: (pasted) => set({ pasted })
}))
