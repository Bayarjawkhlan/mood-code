import { create } from 'zustand'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectId, Thread } from '@/features/workspace/types'
import { isRecord, oneOf, stringOr } from '@/lib/parse'
import { BOARD_LAYOUTS, DEFAULT_LIMITS, MAX_EVENTS } from './constants'
import type { FactoryState } from './engine'
import { markInterrupted, parseFactoryLimits, parseJobs } from './parse'
import type { BoardLayout, FactoryLimits, Job, JobDraft, JobEventKind, JobFacts, JobView } from './types'

export type JobEditor = { jobId: string | null; draft: JobDraft; saved: JobDraft }

type JobsStore = {
  jobs: Array<Job>
  isPaused: boolean
  limits: FactoryLimits
  layout: BoardLayout
  // Shows the threads that are not jobs on the board too.
  showsThreads: boolean
  lastProjectId: ProjectId | null
  // Worked out from the jobs and their threads each time either changes. None of the rest is saved.
  views: ReadonlyMap<string, JobView>
  liveFacts: ReadonlyMap<string, JobFacts>
  factory: FactoryState
  projectFilter: ProjectId | null
  search: string
  openJobId: string | null
  editor: JobEditor | null
  add: (jobs: ReadonlyArray<Job>) => void
  change: (id: string, change: (job: Job) => Job) => void
  remove: (ids: ReadonlySet<string>) => void
  setPaused: (isPaused: boolean) => void
  setLimits: (limits: Partial<FactoryLimits>) => void
  setLayout: (layout: BoardLayout) => void
  setShowsThreads: (showsThreads: boolean) => void
  setProjectFilter: (projectFilter: ProjectId | null) => void
  setSearch: (search: string) => void
  openJob: (openJobId: string | null) => void
  openEditor: (editor: JobEditor | null) => void
  changeDraft: (patch: Partial<JobDraft>) => void
}

export const useJobs = create<JobsStore>()((set) => ({
  jobs: [],
  isPaused: false,
  limits: DEFAULT_LIMITS,
  layout: 'board',
  showsThreads: false,
  lastProjectId: null,
  views: new Map(),
  liveFacts: new Map(),
  factory: { kind: 'empty' },
  projectFilter: null,
  search: '',
  openJobId: null,
  editor: null,
  add: (jobs) => set((state) => ({ jobs: [...state.jobs, ...jobs] })),
  change: (id, change) => set((state) => ({ jobs: state.jobs.map((job) => (job.id === id ? change(job) : job)) })),
  // A link to a job that is gone would hold the others back for good.
  remove: (ids) =>
    set((state) => ({
      jobs: state.jobs
        .filter((job) => !ids.has(job.id))
        .map((job) =>
          job.after.some((id) => ids.has(id)) ? { ...job, after: job.after.filter((id) => !ids.has(id)) } : job
        ),
      openJobId: state.openJobId !== null && ids.has(state.openJobId) ? null : state.openJobId
    })),
  setPaused: (isPaused) => set({ isPaused }),
  setLimits: (limits) => set((state) => ({ limits: { ...state.limits, ...limits } })),
  setLayout: (layout) => set({ layout }),
  setShowsThreads: (showsThreads) => set({ showsThreads }),
  setProjectFilter: (projectFilter) => set({ projectFilter }),
  setSearch: (search) => set({ search }),
  openJob: (openJobId) => set({ openJobId }),
  openEditor: (editor) => set({ editor }),
  changeDraft: (patch) =>
    set((state) => (state.editor ? { editor: { ...state.editor, draft: { ...state.editor.draft, ...patch } } } : state))
}))

export const withEvent = (job: Job, kind: JobEventKind, at: number, text: string | null = null): Job => ({
  ...job,
  timeline: [...job.timeline, { at, kind, text }].slice(-MAX_EVENTS)
})

export const jobOfThread = (threadId: string) =>
  useJobs.getState().jobs.find((job) => job.threadId === threadId) ?? null

// The app's own tidying (settling old threads, removing worktrees) must not finish a job or take its files away.
export const isHeldByJob = (threadId: string) => {
  const job = jobOfThread(rootOf(threadId))
  return job !== null && useJobs.getState().views.get(job.id)?.group !== 'finished'
}

const rootOf = (threadId: string) => {
  const { threads } = useWorkspace.getState()
  const seen = new Set<string>()
  let id = threadId
  while (!seen.has(id)) {
    seen.add(id)
    id = threads.find((thread) => thread.id === id)?.parent?.threadId ?? id
  }
  return id
}

export const PERSISTED_JOB_KEYS = ['jobs', 'isPaused', 'limits', 'layout', 'showsThreads', 'lastProjectId'] as const

export const jobsSnapshot = () => {
  const { jobs, isPaused, limits, layout, showsThreads, lastProjectId, views } = useJobs.getState()
  const working = jobs.flatMap((job) => (views.get(job.id)?.isOpen && job.phase.kind === 'running' ? [job.id] : []))
  return { jobs, isPaused, limits, layout, showsThreads, lastProjectId, working }
}

export const hydrateJobs = (data: unknown, projectIds: ReadonlyArray<string>, threads: ReadonlyArray<Thread>) => {
  if (!isRecord(data)) return
  const now = Date.now()
  const known = { projectIds: new Set(projectIds) }
  const jobs = parseJobs(data.jobs, known, now)
  const working = new Set(
    Array.isArray(data.working) ? data.working.filter((id): id is string => typeof id === 'string') : []
  )
  const lastProjectId = stringOr(data.lastProjectId, null)
  useJobs.setState({
    jobs: markInterrupted(jobs, working, threads, now),
    isPaused: data.isPaused === true,
    limits: parseFactoryLimits(isRecord(data.limits) ? data.limits : {}),
    layout: oneOf(data.layout, BOARD_LAYOUTS, 'board'),
    showsThreads: data.showsThreads === true,
    lastProjectId: lastProjectId !== null && known.projectIds.has(lastProjectId) ? (lastProjectId as ProjectId) : null
  })
}
