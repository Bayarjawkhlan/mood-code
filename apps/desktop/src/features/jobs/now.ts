import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { NO_TRIES } from './gate'
import { useJobs } from './store'
import type { Job } from './types'

// What the runner and the files that do its work share. They call each other through `refresh`.

export const findJob = (id: string) => useJobs.getState().jobs.find((job) => job.id === id)

export const changeJob = (id: string, update: (job: Job) => Job) => useJobs.getState().change(id, update)

export const threadsNow = () => useWorkspace.getState().threads

export const findThread = (id: string | null) =>
  id === null ? undefined : threadsNow().find((thread) => thread.id === id)

export const projectOf = (job: Pick<Job, 'projectId'>) =>
  useWorkspace.getState().projects.find((project) => project.id === job.projectId)

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

let refreshBoard = () => {}

export const onRefresh = (refresh: () => void) => {
  refreshBoard = refresh
}

export const refresh = () => refreshBoard()

let saveState: () => Promise<void> = () => Promise.resolve()

export const onSave = (save: () => Promise<void>) => {
  saveState = save
}

// For a step that must not be taken before it is on the disk.
export const saveFirst = () => saveState()

export const save = () => saveState().catch((error: unknown) => console.error('Could not save the jobs', error))

// What was handed in before the work went on stays to read, but nothing counts it any more.
export const outdated = (
  job: Job
): Pick<Job, 'handIn' | 'lastHandIn' | 'tries' | 'landing' | 'landed' | 'risk' | 'isHeldBack' | 'mayPush'> => ({
  handIn: null,
  lastHandIn: job.handIn ?? job.lastHandIn,
  tries: { ...job.tries, checks: 0, reads: 0, reviews: 0 },
  landing: null,
  landed: null,
  risk: null,
  isHeldBack: false,
  mayPush: false
})

// The user asked for something new, so its agent gets all its rounds again.
export const freshTries = { tries: NO_TRIES }

// Jobs that were to be merged one after the other stop at the first one that is not.
export const stopBatch = (batch: string) => {
  for (const { id, landing } of useJobs.getState().jobs)
    if (landing?.batch === batch && landing.problem === null) changeJob(id, (job) => ({ ...job, landing: null }))
}

export const lastErrorOf = (thread: Thread | undefined) => {
  const notice = thread?.items.findLast((item) => item.kind === 'notice' && item.tone === 'error')
  return notice?.kind === 'notice' ? (notice.text.split('\n')[0] ?? null) : null
}
