import { create } from 'zustand'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectId, Thread } from '@/features/workspace/types'
import { isRecord, numberOr, oneOf, stringOr } from '@/lib/parse'
import { AWAY_AFTER_MS, hasNews } from './away'
import { BOARD_LAYOUTS, CHECKS_AT_ONCE, DEFAULT_LIMITS, MAX_EVENTS, USAGE_STOP } from './constants'
import { useJobDialogs } from './dialogs'
import type { FactoryState } from './engine'
import { afterQuit } from './land'
import type { Overlap } from './overlaps'
import {
  clampTo,
  markInterrupted,
  parseBreakdown,
  parseChecksAtOnce,
  parseDrafts,
  parseEditor,
  parseFactoryLimits,
  parseJobs,
  parseLandModes,
  parseMerges,
  parseNights,
  parseProjectChecks,
  parseRecipes,
  parseReviews,
  parseTeamProjects,
  parseTidies
} from './parse'
import type {
  BoardLayout,
  Breakdown,
  FactoryLimits,
  Job,
  JobDraft,
  JobEditor,
  JobEventKind,
  JobFacts,
  JobView,
  LandMode,
  LandTidy,
  MergeRecord,
  Night,
  ProjectCheck,
  Recipe
} from './types'

type JobsStore = {
  jobs: Array<Job>
  isPaused: boolean
  limits: FactoryLimits
  // In percent of an account's usage window. Above it nothing new starts there.
  usageStopAt: number
  layout: BoardLayout
  // Shows the threads that are not jobs on the board too.
  showsThreads: boolean
  lastProjectId: ProjectId | null
  // The user's own; the built-in ones are constants.
  recipes: Array<Recipe>
  // By project id.
  checks: Record<string, ProjectCheck>
  checksAtOnce: number
  // The last choice of the Review switch, by project id. A project that is not in it has it on.
  reviews: Readonly<Record<string, boolean>>
  // The project the issues of a Linear team become jobs in, by team id.
  teamProjects: Readonly<Record<string, ProjectId>>
  breakdown: Breakdown | null
  // How finished jobs land, by project id. A project that is not in it asks.
  landModes: Readonly<Record<string, LandMode>>
  nights: ReadonlyArray<Night>
  // Cut-off moves whose files are still to be put right.
  tidies: ReadonlyArray<LandTidy>
  // By project id.
  merges: Readonly<Record<string, MergeRecord>>
  // When the user last did something on the jobs page, and since when the summary for them counts.
  seenAt: number
  awayFrom: number | null
  editor: JobEditor | null
  // Text typed but not sent, by where it was typed.
  drafts: Readonly<Record<string, string>>
  // Worked out from the jobs and their threads each time either changes. None of the rest is saved.
  views: ReadonlyMap<string, JobView>
  liveFacts: ReadonlyMap<string, JobFacts>
  factory: FactoryState
  // What Git says the jobs at work have changed so far, by job id.
  changedFiles: ReadonlyMap<string, ReadonlyArray<string>>
  overlaps: ReadonlyMap<string, ReadonlyArray<Overlap>>
  projectFilter: ProjectId | null
  search: string
  openJobId: string | null
  add: (jobs: ReadonlyArray<Job>) => void
  change: (id: string, change: (job: Job) => Job) => void
  remove: (ids: ReadonlySet<string>) => void
  setPaused: (isPaused: boolean) => void
  setLimits: (limits: Partial<FactoryLimits>) => void
  setUsageStopAt: (usageStopAt: number) => void
  setChecksAtOnce: (checksAtOnce: number) => void
  setReview: (projectId: ProjectId, wantsReview: boolean) => void
  setTeamProject: (teamId: string, projectId: ProjectId) => void
  setCheck: (projectId: ProjectId, check: ProjectCheck | null) => void
  setRecipes: (recipes: Array<Recipe>) => void
  setLandMode: (projectId: ProjectId, mode: LandMode) => void
  setNights: (change: (nights: ReadonlyArray<Night>) => ReadonlyArray<Night>) => void
  setTidies: (change: (tidies: ReadonlyArray<LandTidy>) => ReadonlyArray<LandTidy>) => void
  setMerge: (projectId: string, record: MergeRecord | null) => void
  setBreakdown: (breakdown: Breakdown | null) => void
  changeBreakdown: (change: (breakdown: Breakdown) => Breakdown) => void
  setLayout: (layout: BoardLayout) => void
  setShowsThreads: (showsThreads: boolean) => void
  setProjectFilter: (projectFilter: ProjectId | null) => void
  setSearch: (search: string) => void
  openJob: (openJobId: string | null) => void
  openEditor: (editor: JobEditor | null) => void
  changeDraft: (patch: Partial<JobDraft>) => void
  setDraft: (key: string, text: string) => void
  noteAway: (now: number) => void
  markSeen: (now: number) => void
  endAway: (now: number) => void
}

export const useJobs = create<JobsStore>()((set) => ({
  jobs: [],
  isPaused: false,
  limits: DEFAULT_LIMITS,
  usageStopAt: USAGE_STOP.usual,
  layout: 'board',
  showsThreads: false,
  lastProjectId: null,
  recipes: [],
  checks: {},
  checksAtOnce: CHECKS_AT_ONCE.usual,
  reviews: {},
  teamProjects: {},
  breakdown: null,
  landModes: {},
  nights: [],
  tidies: [],
  merges: {},
  seenAt: Date.now(),
  awayFrom: null,
  editor: null,
  drafts: {},
  views: new Map(),
  liveFacts: new Map(),
  factory: { kind: 'empty' },
  changedFiles: new Map(),
  overlaps: new Map(),
  projectFilter: null,
  search: '',
  openJobId: null,
  add: (jobs) => set((state) => ({ jobs: [...state.jobs, ...jobs] })),
  change: (id, change) =>
    set((state) => ({
      jobs: state.jobs.map((job) => (job.id === id ? change(job) : job))
    })),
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
  setUsageStopAt: (usageStopAt) => set({ usageStopAt }),
  // One project never gets more places than there are.
  setLimits: (limits) =>
    set((state) => {
      const next = { ...state.limits, ...limits }
      return { limits: { ...next, perProject: Math.min(next.perProject, next.total) } }
    }),
  setChecksAtOnce: (checksAtOnce) => set({ checksAtOnce }),
  setReview: (projectId, wantsReview) => set((state) => ({ reviews: { ...state.reviews, [projectId]: wantsReview } })),
  setTeamProject: (teamId, projectId) =>
    set((state) => ({ teamProjects: { ...state.teamProjects, [teamId]: projectId } })),
  setCheck: (projectId, check) =>
    set((state) => {
      const { [projectId]: _before, ...rest } = state.checks
      return {
        checks: check === null ? rest : { ...rest, [projectId]: check }
      }
    }),
  setRecipes: (recipes) => set({ recipes }),
  // What a rule had begun was begun by the old one. A branch that moves this very moment is past stopping.
  setLandMode: (projectId, mode) =>
    set(({ jobs, landModes }) => ({
      landModes: { ...landModes, [projectId]: mode },
      jobs:
        mode === (landModes[projectId] ?? 'ask')
          ? jobs
          : jobs.map((job) =>
              job.projectId === projectId && job.landing?.by !== 'owner' && !job.landing?.move
                ? { ...job, landing: null, risk: null }
                : job
            )
    })),
  setNights: (change) => set((state) => ({ nights: change(state.nights) })),
  setTidies: (change) => set((state) => ({ tidies: change(state.tidies) })),
  setMerge: (projectId, record) =>
    set((state) => {
      const { [projectId]: _before, ...rest } = state.merges
      return { merges: record === null ? rest : { ...rest, [projectId]: record } }
    }),
  setBreakdown: (breakdown) => set({ breakdown }),
  changeBreakdown: (change) => set((state) => (state.breakdown ? { breakdown: change(state.breakdown) } : state)),
  setLayout: (layout) => set({ layout }),
  setShowsThreads: (showsThreads) => set({ showsThreads }),
  setProjectFilter: (projectFilter) => set({ projectFilter }),
  setSearch: (search) => set({ search }),
  openJob: (openJobId) => set({ openJobId }),
  openEditor: (editor) => set({ editor }),
  changeDraft: (patch) =>
    set((state) =>
      state.editor
        ? {
            editor: {
              ...state.editor,
              draft: { ...state.editor.draft, ...patch }
            }
          }
        : state
    ),
  setDraft: (key, text) =>
    set((state) => {
      const { [key]: _before, ...rest } = state.drafts
      return { drafts: text === '' ? rest : { ...rest, [key]: text } }
    }),
  noteAway: (now) => set((state) => ({ awayFrom: awayFromAt(state, now) })),
  markSeen: (now) => set((state) => ({ awayFrom: awayFromAt(state, now), seenAt: now })),
  endAway: (now) => set({ awayFrom: null, seenAt: now })
}))

const awayFromAt = ({ jobs, seenAt, awayFrom }: Pick<JobsStore, 'jobs' | 'seenAt' | 'awayFrom'>, now: number) =>
  now - seenAt >= AWAY_AFTER_MS && hasNews(jobs, seenAt) ? seenAt : awayFrom

export const withEvent = (job: Job, kind: JobEventKind, at: number, text: string | null = null): Job => ({
  ...job,
  timeline: [...job.timeline, { at, kind, text }].slice(-MAX_EVENTS)
})

export const jobOfThread = (threadId: string) =>
  useJobs.getState().jobs.find((job) => job.threadId === threadId) ?? null

// Its session is opened without any way to write, whatever access the thread has.
export const isReadOnlyJob = (threadId: string) => jobOfThread(threadId)?.isReadOnly === true

// Text by someone else could tell an agent that reads the project to carry it to a page of theirs.
export const readsWeb = (threadId: string) => {
  const job = jobOfThread(threadId)
  return job !== null && job.request === null && job.textBy === null
}

// A finished job's thread is the owner's again, but only for what they write there themselves.
export const isKeptFromPushing = (threadId: string, isByOwner: boolean) => {
  const job = jobOfThread(rootOf(threadId))
  return job !== null && !(isByOwner && (job.phase.kind === 'finished' || job.mayPush))
}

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

export const PERSISTED_JOB_KEYS = [
  'jobs',
  'isPaused',
  'limits',
  'usageStopAt',
  'layout',
  'showsThreads',
  'lastProjectId',
  'recipes',
  'checks',
  'checksAtOnce',
  'reviews',
  'teamProjects',
  'breakdown',
  'landModes',
  'nights',
  'tidies',
  'merges',
  'seenAt',
  'awayFrom',
  'editor',
  'drafts'
] as const

export const movedParts = ({
  phase,
  wave,
  after,
  without,
  startAt,
  isDue,
  startError,
  order,
  endedAt,
  timeline
}: Job) => ({
  phase,
  wave,
  after,
  without,
  startAt,
  isDue,
  startError,
  order,
  endedAt,
  timeline
})

// A job is in the queue while its question is open. A quit is no answer to it.
const withoutOpenQuestion = (jobs: ReadonlyArray<Job>) => {
  const { ask } = useJobDialogs.getState()
  if (ask?.kind !== 'queue' || ask.before.phase.kind === 'queued') return jobs
  return jobs.map((job) =>
    job.id === ask.jobId && job.phase === ask.phase ? { ...job, ...movedParts(ask.before) } : job
  )
}

export const jobsSnapshot = () => {
  const { views, ...state } = useJobs.getState()
  const jobs = withoutOpenQuestion(state.jobs)
  const { isPaused, limits, usageStopAt, layout, showsThreads, lastProjectId } = state
  const { recipes, checks, checksAtOnce, reviews, breakdown, editor, drafts, landModes, nights, tidies, merges } = state
  const { seenAt, awayFrom, teamProjects } = state
  const working = jobs.flatMap((job) => (views.get(job.id)?.isOpen && job.phase.kind === 'running' ? [job.id] : []))
  return {
    jobs,
    isPaused,
    limits,
    usageStopAt,
    layout,
    showsThreads,
    lastProjectId,
    recipes,
    checks,
    checksAtOnce,
    reviews,
    teamProjects,
    breakdown,
    landModes,
    nights,
    tidies,
    merges,
    seenAt,
    awayFrom,
    editor,
    drafts,
    working
  }
}

export const hydrateJobs = (data: unknown, projectIds: ReadonlyArray<string>, threads: ReadonlyArray<Thread>) => {
  if (!isRecord(data)) return
  const now = Date.now()
  const known = { projectIds: new Set(projectIds) }
  const jobs = parseJobs(data.jobs, known, now)
  const jobIds = new Set(jobs.map((job) => job.id))
  const working = new Set(
    Array.isArray(data.working) ? data.working.filter((id): id is string => typeof id === 'string') : []
  )
  const lastProjectId = stringOr(data.lastProjectId, null)
  useJobs.setState({
    ...afterQuit({
      jobs: markInterrupted(jobs, working, threads, now),
      nights: parseNights(data.nights, known),
      merges: parseMerges(data.merges, known),
      tidies: parseTidies(data.tidies, known)
    }),
    isPaused: data.isPaused === true,
    limits: parseFactoryLimits(isRecord(data.limits) ? data.limits : {}),
    usageStopAt: clampTo(USAGE_STOP, numberOr(data.usageStopAt, USAGE_STOP.usual)),
    layout: oneOf(data.layout, BOARD_LAYOUTS, 'board'),
    showsThreads: data.showsThreads === true,
    recipes: parseRecipes(data.recipes),
    checks: parseProjectChecks(data.checks, known),
    checksAtOnce: parseChecksAtOnce(data.checksAtOnce),
    reviews: parseReviews(data.reviews, known),
    teamProjects: parseTeamProjects(data.teamProjects, known),
    breakdown: parseBreakdown(data.breakdown, known),
    landModes: parseLandModes(data.landModes, known),
    seenAt: Math.min(numberOr(data.seenAt, now), now),
    awayFrom: numberOr(data.awayFrom, null),
    editor: parseEditor(data.editor, known, jobIds),
    drafts: parseDrafts(data.drafts, jobIds),
    lastProjectId: lastProjectId !== null && known.projectIds.has(lastProjectId) ? (lastProjectId as ProjectId) : null
  })
}
