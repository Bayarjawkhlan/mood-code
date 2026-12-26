import { create } from 'zustand'
import type { ProjectId } from '@/features/workspace/types'
import type { StartWarning } from './engine'
import type { Job, JobPhase, Night } from './types'

export type JobAsk =
  // The job is in the queue already, and is not started while this is open. `before` is what Escape brings back.
  // `phase` is the one it had when the question came up: with another one, somebody has decided meanwhile.
  | { kind: 'queue'; jobId: string; before: Job; phase: JobPhase }
  | { kind: 'start'; jobId: string; warnings: Array<StartWarning> }
  | {
      kind: 'giveUp' | 'finish' | 'settle' | 'close' | 'reopen' | 'returnPlan' | 'throwAway' | 'delete'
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
  // The jobs of Pending that can be started together, and the ones ticked at first. Null ticks a whole project.
  starting: { offered: ReadonlyArray<string>; ticked: ReadonlyArray<string> | null } | null
  // Cards of Pending that were selected.
  picked: ReadonlySet<string>
  areRecipesOpen: boolean
  isInsightOpen: boolean
  isAddingFromIssues: boolean
  // The project whose check command is being picked.
  checkFor: ProjectId | null
  // Until the next start of the app; the job's own card goes on saying that nothing was checked.
  isCheckNoticeHidden: boolean
  // Projects whose last job was queued to run on Auto, so ten cards do not need ten answers. Until the next start.
  autoIn: ReadonlySet<ProjectId>
  setAsk: (ask: JobAsk | null) => void
  setLandAsk: (landAsk: LandAsk | null) => void
  setWide: (isWide: boolean) => void
  setReading: (reading: JobDialogsStore['reading']) => void
  setPasted: (pasted: { text: string } | null) => void
  setBreakingDown: (isBreakingDown: boolean) => void
  setStarting: (starting: JobDialogsStore['starting']) => void
  togglePicked: (jobId: string) => void
  clearPicked: () => void
  setRecipesOpen: (areRecipesOpen: boolean) => void
  setInsightOpen: (isInsightOpen: boolean) => void
  setAddingFromIssues: (isAddingFromIssues: boolean) => void
  setCheckFor: (checkFor: ProjectId | null) => void
  hideCheckNotice: () => void
  setAutoIn: (projectId: ProjectId, isAuto: boolean) => void
}

export const useJobDialogs = create<JobDialogsStore>()((set) => ({
  ask: null,
  landAsk: null,
  isWide: false,
  reading: null,
  pasted: null,
  isBreakingDown: false,
  starting: null,
  picked: new Set(),
  areRecipesOpen: false,
  isInsightOpen: false,
  isAddingFromIssues: false,
  checkFor: null,
  isCheckNoticeHidden: false,
  autoIn: new Set(),
  setAsk: (ask) => set({ ask }),
  setLandAsk: (landAsk) => set({ landAsk }),
  setWide: (isWide) => set({ isWide }),
  setReading: (reading) => set({ reading }),
  setPasted: (pasted) => set({ pasted }),
  setBreakingDown: (isBreakingDown) => set({ isBreakingDown }),
  setStarting: (starting) => set({ starting }),
  togglePicked: (jobId) =>
    set(({ picked }) => {
      const next = new Set(picked)
      if (!next.delete(jobId)) next.add(jobId)
      return { picked: next }
    }),
  clearPicked: () => set({ picked: new Set() }),
  setRecipesOpen: (areRecipesOpen) => set({ areRecipesOpen }),
  setInsightOpen: (isInsightOpen) => set({ isInsightOpen }),
  setAddingFromIssues: (isAddingFromIssues) => set({ isAddingFromIssues }),
  setCheckFor: (checkFor) => set({ checkFor }),
  hideCheckNotice: () => set({ isCheckNoticeHidden: true }),
  setAutoIn: (projectId, isAuto) =>
    set(({ autoIn }) => ({
      autoIn: new Set([...[...autoIn].filter((id) => id !== projectId), ...(isAuto ? [projectId] : [])])
    }))
}))
