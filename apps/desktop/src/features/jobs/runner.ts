import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { hasMail, stopTreeAndRequests } from '@/features/orchestration/run-tree'
import { finalReply } from '@/features/orchestration/views'
import { useSettings } from '@/features/settings/store'
import { useApprovals, useQuestions } from '@/features/threads/store'
import {
  choiceProvider,
  deleteThread,
  projectThreadChoice,
  removeQueued,
  sendPrompt,
  usableChoice
} from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Project, Thread, ThreadWorktree } from '@/features/workspace/types'
import { settleThread } from '@/features/workspace/utils'
import { worktreeSlug } from '@/features/worktrees/names'
import { createThreadWorktree, defaultBase, deleteThreadWorktree, hasHadWorktree } from '@/features/worktrees/utils'
import { ipc } from '@/lib/ipc'
import { PULSE_MS, REFRESH_MS } from './constants'
import { useJobDialogs } from './dialogs'
import { accountOfThread, boardOf, factoryState, jobTree, nextSteps } from './engine'
import type { Board, JobStep, JobsWorld } from './engine'
import { jobFacts } from './facts'
import { tellAbout } from './notices'
import { askHandInPrompt, goOnPrompt, handInFromReply, jobPrompt, reopenPrompt, wrapUpPrompt } from './prompts'
import { isCoveredBy, readRemains } from './remains'
import type { JobRemains } from './remains'
import { useJobs, withEvent } from './store'
import type { Job, JobFacts, JobRequest, JobView } from './types'

// The engine says what is and what comes next; this file does it. Every start goes through `begin`, which is the only
// place a job gets an agent.

const store = () => useJobs.getState()

export const findJob = (id: string) => store().jobs.find((job) => job.id === id)

const change = (id: string, update: (job: Job) => Job) => store().change(id, update)

const threadsNow = () => useWorkspace.getState().threads

const findThread = (id: string | null) => (id === null ? undefined : threadsNow().find((thread) => thread.id === id))

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

// The world

const launching = new Set<string>()

// Whether a project's jobs share its folder because it has no Git; missing until Git was asked.
const isSharedByProject = new Map<string, boolean>()

const firstSeen = new Map<string, number>()

const sinceOf = (key: string, now: number) => {
  const known = firstSeen.get(key)
  if (known !== undefined) return known
  firstSeen.set(key, now)
  return now
}

const openRequests = (now: number) => {
  const requests = new Map<string, Array<JobRequest>>()
  const add = (threadId: string, request: JobRequest) =>
    requests.set(threadId, [...(requests.get(threadId) ?? []), request])
  const open = new Set<string>()
  for (const [threadId, questions] of Object.entries(useQuestions.getState().byThread)) {
    for (const { requestId, questions: asked } of questions) {
      const key = `${threadId}/${requestId}`
      open.add(key)
      add(threadId, { kind: 'question', text: asked[0]?.question ?? '', since: sinceOf(key, now) })
    }
  }
  for (const [threadId, approvals] of Object.entries(useApprovals.getState().byThread)) {
    for (const { requestId, tool } of approvals) {
      const key = `${threadId}/${requestId}`
      open.add(key)
      add(threadId, { kind: 'approval', tool, since: sinceOf(key, now) })
    }
  }
  for (const key of firstSeen.keys()) if (!open.has(key)) firstSeen.delete(key)
  return requests
}

const accountOf = (job: Job) => {
  const kept = findThread(job.threadId)
  if (kept) return accountOfThread(kept)
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === job.projectId)
  return project ? usableChoice(job.choice ?? projectThreadChoice(project, Date.now())).instanceId : null
}

export const worldNow = (): JobsWorld => {
  const now = Date.now()
  const { jobs, isPaused, limits } = store()
  return {
    now,
    jobs,
    threads: threadsNow(),
    requests: openRequests(now),
    hasMail,
    launching,
    isPaused,
    limits,
    accountOf,
    sharedProjects: new Set([...isSharedByProject].flatMap(([id, isShared]) => (isShared ? [id] : [])))
  }
}

export const boardNow = () => {
  const world = worldNow()
  return { world, board: boardOf(world) }
}

// What the board reads

const isSame = (a: object | undefined, b: object): boolean => {
  if (a === undefined) return false
  const left = Object.entries(a)
  const right = Object.entries(b)
  return (
    left.length === right.length &&
    left.every(([key, value], index) => {
      const [otherKey, other] = right[index] ?? []
      return key === otherKey && (Object.is(value, other) || (isPlain(value) && isPlain(other) && isSame(value, other)))
    })
  )
}

const isPlain = (value: unknown): value is object => typeof value === 'object' && value !== null

// Keeps the old entry where nothing changed, so a card is drawn again only when its own job did.
const keepSame = <T extends object>(before: ReadonlyMap<string, T>, after: ReadonlyMap<string, T>) => {
  let hasChanged = before.size !== after.size
  const merged = new Map<string, T>()
  for (const [id, value] of after) {
    const known = before.get(id)
    if (known !== undefined && isSame(known, value)) merged.set(id, known)
    else {
      merged.set(id, value)
      hasChanged = true
    }
  }
  return hasChanged ? merged : before
}

const FACTS_STEP_MS = 10_000

const factsOf = (job: Job, now: number): JobFacts | null => {
  const tree = jobTree(threadsNow(), job.threadId)
  return tree.length === 0 || job.startedAt === null ? null : jobFacts(tree, job.startedAt, now)
}

const publish = (world: JobsWorld, board: Board) => {
  const state = store()
  const facts = new Map<string, JobFacts>()
  const now = Math.floor(world.now / FACTS_STEP_MS) * FACTS_STEP_MS
  for (const job of world.jobs) {
    const live = factsOf(job, now)
    if (live) facts.set(job.id, live)
  }
  const views = keepSame(state.views, board.views)
  const liveFacts = keepSame(state.liveFacts, facts)
  const next = factoryState(world, board)
  const factory = isSame(state.factory, next) ? state.factory : next
  if (views === state.views && liveFacts === state.liveFacts && factory === state.factory) return
  const before = state.views
  useJobs.setState({ views, liveFacts, factory })
  if (views !== before) tellAbout(world.jobs, before, views)
}

// Starting

let saveNow: () => Promise<void> = () => Promise.resolve()

const save = () => saveNow().catch((error: unknown) => console.error('Could not save the jobs', error))

// Nothing may run under the default account because the user's own ones are not read yet.
const areAccountsReady = () => useProviders.getState().instances.length > 0

const askGit = async (project: Project) => {
  const { isRepo, problem } = await ipc.gitStatus(project.path)
  if (problem !== null) throw new Error(t`Git could not read the project folder: ${problem}`)
  if (!isRepo && (hasHadWorktree(project.id) || store().jobs.some((job) => job.projectId === project.id && job.work)))
    throw new Error(t`Jobs in this project had worktrees before, but its folder has no Git repository now.`)
  isSharedByProject.set(project.id, !isRepo)
  return isRepo
}

const probing = new Set<string>()

const learnAboutGit = (projectId: string) => {
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === projectId)
  if (!project || probing.has(projectId)) return
  probing.add(projectId)
  askGit(project)
    // The start itself asks again and says what is wrong.
    .catch(() => isSharedByProject.set(projectId, false))
    .finally(() => {
      probing.delete(projectId)
      refreshSoon()
    })
}

const newThread = (job: Job, project: Project, choice: ModelChoice, worktree: ThreadWorktree | null): Thread => {
  const now = Date.now()
  return {
    id: newId(),
    projectId: project.id,
    scratchPath: null,
    title: job.title,
    agent: choiceProvider(choice),
    externalId: null,
    pendingStart: null,
    createdAt: now,
    updatedAt: now,
    settledAt: null,
    snoozedUntil: null,
    pinnedAt: null,
    archivedAt: null,
    turnStartedAt: null,
    lastTurnEndedAt: null,
    lastTurnDurationMs: null,
    lastTurnStatus: null,
    choice,
    queue: [],
    unread: false,
    items: [],
    subThreads: [],
    ...(worktree && { worktree })
  }
}

export const jobBranch = (prefix: string, title: string, tail: string) =>
  `${prefix.trim()}job/${worktreeSlug(title, tail)}`

const baseOf = async (project: Project) => {
  const branches = await ipc.gitBranches(project.path)
  const base = defaultBase(branches)
  if (base === null) throw new Error(t`The project has no commit yet, so there is nothing to start a branch from.`)
  return base
}

class FolderBusyError extends Error {}

const isWanted = (jobId: string) => findJob(jobId)?.phase.kind === 'running'

// The thread and its worktree are saved with the job before any agent starts, so a crash leaves nothing unaccounted.
const openThread = async (job: Job): Promise<string | null> => {
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === job.projectId)
  if (!project) throw new Error(t`Its project was removed. Give the job another one.`)
  const isRepo = await askGit(project)
  if (!isRepo && boardNow().world.jobs.some((other) => other.id !== job.id && usesFolderOf(project.id, other)))
    throw new FolderBusyError(t`Another job works in this project’s folder, and without Git they would share it.`)
  const choice = usableChoice(job.choice ?? projectThreadChoice(project, Date.now()))
  const worktree = isRepo
    ? {
        base: await baseOf(project),
        branch: jobBranch(useSettings.getState().worktreeBranchPrefix, job.title, newId()),
        path: null,
        root: null
      }
    : null
  if (!isWanted(job.id)) return null
  const thread = newThread(job, project, choice, worktree)
  useWorkspace.getState().addThread(thread)
  change(job.id, (current) => ({
    ...current,
    threadId: thread.id,
    work: worktree && { base: worktree.base, branch: worktree.branch, path: null }
  }))
  try {
    if (worktree) await makeWorktree(job.id, thread, project)
  } catch (error) {
    deleteThread(thread.id)
    change(job.id, (current) => ({ ...current, threadId: null, work: null }))
    throw error
  }
  if (isWanted(job.id)) return thread.id
  deleteThread(thread.id)
  change(job.id, (current) => ({ ...current, threadId: null, work: null }))
  return null
}

const usesFolderOf = (projectId: string, job: Job) => {
  const thread = findThread(job.threadId)
  return (
    job.projectId === projectId &&
    thread !== undefined &&
    thread.worktree === undefined &&
    store().views.get(job.id)?.isOpen === true
  )
}

const makeWorktree = async (jobId: string, thread: Thread, project: Project) => {
  const path = await createThreadWorktree(thread, project, { isShown: false })
  const made = findThread(thread.id)?.worktree
  change(jobId, (current) => ({
    ...current,
    work: current.work && { ...current.work, branch: made?.branch ?? current.work.branch, path }
  }))
}

// A job whose worktree was removed would go on in the project folder; it gets a new one from its own branch instead.
const ensureWorktree = async (job: Job, thread: Thread) => {
  const { work } = job
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === job.projectId)
  if (!work || !project || thread.worktree?.path != null) return
  const branches = await ipc.gitBranches(project.path)
  const from = branches.branches.some((branch) => branch.name === work.branch) ? work.branch : work.base
  const branch = jobBranch(useSettings.getState().worktreeBranchPrefix, job.title, newId())
  const worktree = { base: from, branch, path: null, root: null }
  useWorkspace.getState().updateThread(thread.id, { worktree })
  change(job.id, (current) => ({ ...current, work: { ...work, branch, path: null } }))
  await makeWorktree(job.id, { ...thread, worktree }, project)
  const made = findThread(thread.id)?.worktree
  if (made) useWorkspace.getState().updateThread(thread.id, { worktree: { ...made, base: work.base } })
}

const placeOf = (thread: Thread) => ({
  branch: thread.worktree?.branch ?? null,
  base: thread.worktree?.base ?? null
})

const relativeTo = (path: string, folder: string) =>
  path === folder ? '.' : path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path

const withFiles = (text: string, job: Job) => {
  if (job.files.length === 0) return text
  const folder = useWorkspace.getState().projects.find((project) => project.id === job.projectId)?.path ?? ''
  const lines = job.files.map((file) => `- ${relativeTo(file.path, folder)}${file.isDir ? '/' : ''}`)
  return `${text}\n\n## Attached files\n\n${lines.join('\n')}`
}

// What was handed in before the work went on stays to read, but nothing counts it any more.
const outdated = (job: Job): Pick<Job, 'handIn' | 'lastHandIn'> => ({
  handIn: null,
  lastHandIn: job.handIn ?? job.lastHandIn
})

type Begin = {
  // What the agent is told when its thread already knows the job.
  text: string | null
  event: { kind: 'started' | 'wentOn' | 'reopened'; text: string | null }
  clearsHandIn: boolean
}

const isBusy = (jobId: string) => launching.has(jobId) || boardNow().board.views.get(jobId)?.isOpen === true

// Resolves to whether an agent works on the job now. A start that fails puts the job back where it was.
const begin = async (jobId: string, { text, event, clearsHandIn }: Begin): Promise<boolean> => {
  const before = findJob(jobId)
  if (!before || isBusy(jobId)) return false
  launching.add(jobId)
  const now = Date.now()
  change(jobId, (job) =>
    withEvent(
      {
        ...job,
        phase: { kind: 'running', at: now },
        wave: job.wave ?? (job.startAt === null ? runningWave(job) : null),
        startError: null,
        handInAskedAt: null,
        ...(clearsHandIn && outdated(job)),
        interruptions: event.kind === 'wentOn' ? job.interruptions : 0,
        startedAt: job.startedAt ?? now,
        endedAt: null
      },
      event.kind,
      now,
      event.text
    )
  )
  refreshNow()
  await save()
  try {
    const kept = findThread(before.threadId)
    const threadId = kept ? kept.id : await openThread(before)
    if (threadId === null) return false
    if (kept) await ensureWorktree(before, kept)
    await save()
    const job = findJob(jobId)
    const thread = findThread(threadId)
    if (!job || !thread || !isWanted(jobId)) return false
    const knowsJob = before.startedAt !== null && thread.items.some((item) => item.kind === 'user')
    sendPrompt(thread.id, {
      text: knowsJob && text !== null ? text : withFiles(jobPrompt(job, placeOf(thread)), job),
      images: knowsJob ? [] : job.images
    })
    return true
  } catch (error) {
    const reason = errorText(error)
    // Nothing is wrong with a job whose folder is taken: it waits for its turn like before.
    const isRefused = error instanceof FolderBusyError
    change(jobId, (job) => {
      const back = {
        ...job,
        startedAt: before.startedAt,
        handIn: before.handIn,
        lastHandIn: before.lastHandIn,
        endedAt: before.endedAt
      }
      if (isRefused) return { ...back, phase: before.phase, wave: before.wave, timeline: before.timeline }
      const failedAt = Date.now()
      return withEvent(
        { ...back, phase: { ...before.phase, at: failedAt }, startError: reason },
        'startFailed',
        failedAt,
        reason
      )
    })
    toast.error(t`Could not start the job`, { description: `${before.title}: ${reason}` })
    return false
  } finally {
    launching.delete(jobId)
    refreshNow()
  }
}

// A job started by hand joins the wave at work, so the next wave waits for it too.
const runningWave = (job: Job) => {
  const { views, jobs } = store()
  const waves = jobs.flatMap((other) =>
    other.id !== job.id &&
    other.projectId === job.projectId &&
    other.wave !== null &&
    other.phase.kind !== 'queued' &&
    views.get(other.id)?.group !== 'finished' &&
    views.get(other.id)?.column !== 'pending'
      ? [other.wave]
      : []
  )
  return waves.length > 0 ? Math.max(...waves) : 1
}

export const startJob = (jobId: string) =>
  begin(jobId, { text: null, event: { kind: 'started', text: null }, clearsHandIn: true })

const whyItStopped = (job: Job, thread: Thread | undefined) =>
  job.phase.kind === 'paused' && job.phase.why === 'interrupted'
    ? 'interrupted'
    : thread?.lastTurnStatus === 'failed'
      ? 'failed'
      : 'user'

// `isByHand` false is the one time a job goes on by itself after a quit; a second quit asks the user.
export const goOnJob = (jobId: string, { isByHand = true } = {}) => {
  const job = findJob(jobId)
  if (!job) return Promise.resolve(false)
  const thread = findThread(job.threadId)
  if (!thread) return startJob(jobId)
  if (isByHand) change(jobId, (current) => ({ ...current, interruptions: 0 }))
  return begin(jobId, {
    text: goOnPrompt(whyItStopped(job, thread)),
    event: { kind: job.startedAt === null ? 'started' : 'wentOn', text: null },
    clearsHandIn: true
  })
}

export const reopenJob = (jobId: string, request: string) => {
  const job = findJob(jobId)
  if (!job || !findThread(job.threadId)) return Promise.resolve(false)
  return begin(jobId, {
    text: reopenPrompt(request, job),
    event: { kind: 'reopened', text: request.trim() },
    clearsHandIn: true
  })
}

// Stopping

const dropWrapUp = (job: Job) => {
  const text = wrapUpPrompt(job)
  const thread = findThread(job.threadId)
  for (const item of thread?.queue ?? []) if (item.text === text) removeQueued(thread?.id ?? '', item.id)
}

const stopAgents = (jobId: string) => {
  const job = findJob(jobId)
  if (!job) return
  dropWrapUp(job)
  if (findThread(job.threadId) && job.threadId !== null) stopTreeAndRequests(job.threadId)
}

const freezeFacts = (job: Job): Job => ({ ...job, facts: factsOf(job, Date.now()) ?? job.facts })

export const pauseJob = (jobId: string) => {
  const now = Date.now()
  change(jobId, (job) =>
    withEvent(
      { ...freezeFacts(job), phase: { kind: 'paused', at: now, why: 'user' }, handInAskedAt: null },
      'paused',
      now
    )
  )
  stopAgents(jobId)
  refreshNow()
}

// Stopped work goes to review as stopped, whatever state it is in.
export const stopForReview = (jobId: string) => {
  const now = Date.now()
  change(jobId, (job) =>
    withEvent({ ...freezeFacts(job), phase: { kind: 'stopped', at: now }, endedAt: now }, 'stopped', now)
  )
  stopAgents(jobId)
  refreshNow()
  void countLines(jobId)
}

export const askForHandIn = (jobId: string) => {
  const job = findJob(jobId)
  if (!job || job.threadId === null) return
  change(jobId, (current) => withEvent({ ...current, handInAskedAt: Date.now() }, 'askedHandIn', Date.now()))
  sendPrompt(job.threadId, { text: wrapUpPrompt(job), images: [] })
  refreshNow()
}

const backToPending = (job: Job, now: number): Job =>
  withEvent(
    {
      ...freezeFacts(job),
      phase: { kind: 'pending', at: now },
      wave: null,
      startAt: null,
      isDue: false,
      without: [],
      startError: null,
      handInAskedAt: null
    },
    'unqueued',
    now
  )

export const takeOffQueue = (jobId: string) => {
  change(jobId, (job) => backToPending(job, Date.now()))
  // Also ends a wait for a usage limit, which would start the agent again.
  stopAgents(jobId)
  refreshNow()
}

const STOP_POLL_MS = 100

const STOP_TIMEOUT_MS = 15_000

const agentsStopped = async (threadId: string) => {
  const until = Date.now() + STOP_TIMEOUT_MS
  const isWorking = () => jobTree(threadsNow(), threadId).some((thread) => thread.turnStartedAt !== null)
  while (isWorking() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, STOP_POLL_MS))
  return !isWorking()
}

// Deletes the worktree with what is not committed. Commits stay on the branch, and the thread stays, settled.
export const throwAwayWork = async (jobId: string, shown: JobRemains) => {
  const { threadId } = findJob(jobId) ?? {}
  takeOffQueue(jobId)
  if (threadId == null) return
  if (!(await agentsStopped(threadId))) {
    toast.error(t`The agent did not stop in time, so its work was kept.`)
    return
  }
  const remains = await readRemains({ threadId, projectId: findJob(jobId)?.projectId ?? null })
  if (remains && !isCoveredBy(remains, shown)) {
    toast.error(t`Its worktree holds more than you were shown, so its work was kept.`)
    return
  }
  if (findThread(threadId)?.worktree && !(await deleteThreadWorktree(threadId, true))) return
  change(jobId, (job) => ({
    ...job,
    threadId: null,
    work: null,
    handIn: null,
    lastHandIn: null,
    facts: null,
    startedAt: null,
    interruptions: 0
  }))
  settleThread(threadId, true)
  refreshNow()
}

// After an end

// Tool calls miss what a command wrote, so the count of a finished job comes from Git.
const countLines = async (jobId: string) => {
  const thread = findThread(findJob(jobId)?.threadId ?? null)
  const path = thread?.worktree?.path
  if (path == null) return
  const summary = await ipc.gitDiffSummary(path).catch(() => null)
  if (summary)
    change(jobId, (job) =>
      job.facts
        ? { ...job, facts: { ...job.facts, added: summary.added, removed: summary.removed, files: summary.files } }
        : job
    )
}

const markHandedIn = (jobId: string) => {
  const endedAt = findThread(findJob(jobId)?.threadId ?? null)?.lastTurnEndedAt ?? Date.now()
  change(jobId, (job) => ({ ...freezeFacts(job), phase: { kind: 'handedIn', at: Date.now() }, endedAt }))
  void countLines(jobId)
}

const askOnce = (jobId: string) => {
  const job = findJob(jobId)
  const thread = findThread(job?.threadId ?? null)
  if (!job || !thread) return
  const now = Date.now()
  change(jobId, (current) => withEvent({ ...current, handInAskedAt: now }, 'askedHandIn', now))
  sendPrompt(thread.id, { text: askHandInPrompt(job), images: [] })
}

// An agent without Mood Code's tools hands in with its words.
const readHandIn = (view: JobView | undefined, job: Job) => {
  const isIdle = view?.isOpen === false && job.phase.kind === 'running' && job.handIn === null
  const thread = isIdle ? findThread(job.threadId) : undefined
  if (thread?.lastTurnStatus !== 'done') return null
  return handInFromReply(finalReply(thread.items), thread.lastTurnEndedAt ?? Date.now())
}

// The loop

// The user is still picking when it should start.
const isAskedAbout = (jobId: string) => {
  const { ask } = useJobDialogs.getState()
  return ask?.kind === 'queue' && ask.jobId === jobId
}

const take = (step: JobStep) => {
  const job = findJob(step.jobId)
  if (!job) return
  switch (step.type) {
    case 'adopt':
      change(job.id, (current) =>
        withEvent(
          {
            ...current,
            phase: { kind: 'running', at: step.at },
            ...(current.handIn && current.handIn.at < step.at && outdated(current)),
            startError: null,
            handInAskedAt: null,
            startedAt: current.startedAt ?? step.at,
            endedAt: null
          },
          current.startedAt === null ? 'started' : 'wentOn',
          step.at
        )
      )
      return
    case 'due':
      change(job.id, (current) => ({ ...current, isDue: true }))
      return
    case 'start':
    case 'goOn':
      if (!areAccountsReady() || isAskedAbout(job.id)) return
      // Two jobs could start side by side in one folder before Git has said whether the project has any.
      if (job.projectId !== null && !isSharedByProject.has(job.projectId)) return
      if (step.type === 'start') void (findThread(job.threadId) ? goOnJob(job.id) : startJob(job.id))
      else void goOnJob(job.id, { isByHand: false })
      return
    case 'askHandIn':
      if (areAccountsReady()) askOnce(job.id)
      return
    case 'handedIn':
      markHandedIn(job.id)
      return
  }
}

let timer: ReturnType<typeof setTimeout> | undefined
let isRefreshing = false
let isAskedAgain = false
let lastRefresh = 0

const refreshOnce = () => {
  const { world, board } = boardNow()
  let hasRead = false
  for (const job of world.jobs) {
    const handIn = readHandIn(board.views.get(job.id), job)
    if (!handIn) continue
    hasRead = true
    change(job.id, (current) => withEvent({ ...current, handIn }, 'handedIn', handIn.at))
  }
  if (hasRead) return null
  for (const { projectId, phase } of world.jobs)
    if (projectId !== null && phase.kind !== 'finished' && !isSharedByProject.has(projectId)) learnAboutGit(projectId)
  publish(world, board)
  const { steps, wakeAt } = nextSteps(world, board)
  for (const step of steps) take(step)
  return wakeAt
}

// Every step changes a store this listens to, so a refresh asked for while one runs is done right after it.
export const refreshNow = () => {
  if (isRefreshing) {
    isAskedAgain = true
    return
  }
  clearTimeout(timer)
  timer = undefined
  isRefreshing = true
  let wakeAt: number | null = null
  try {
    let rounds = 0
    do {
      isAskedAgain = false
      wakeAt = refreshOnce()
      rounds += 1
    } while (isAskedAgain && rounds < 8)
  } finally {
    isRefreshing = false
    lastRefresh = Date.now()
  }
  if (isAskedAgain) refreshSoon()
  else if (wakeAt !== null) wakeIn(wakeAt - Date.now())
}

const wakeIn = (ms: number) => {
  clearTimeout(timer)
  timer = setTimeout(refreshNow, Math.max(0, Math.min(ms, PULSE_MS)) + 5)
}

let isSoon = false

export const refreshSoon = () => {
  if (isRefreshing) {
    isAskedAgain = true
    return
  }
  if (isSoon) return
  isSoon = true
  setTimeout(
    () => {
      isSoon = false
      refreshNow()
    },
    Math.max(0, REFRESH_MS - (Date.now() - lastRefresh))
  )
}

// `saveState` writes the app state; the module that does it imports this feature, so it is passed in.
export const watchJobs = (saveState: () => Promise<void>) => {
  saveNow = saveState
  refreshNow()
  const pulse = setInterval(refreshNow, PULSE_MS)
  const hasJobs = () => store().jobs.length > 0
  const stops = [
    useWorkspace.subscribe((state, previous) => {
      if (hasJobs() && state.threads !== previous.threads) refreshSoon()
    }),
    useApprovals.subscribe(() => hasJobs() && refreshSoon()),
    useQuestions.subscribe(() => hasJobs() && refreshSoon()),
    useProviders.subscribe((state, previous) => {
      if (state.instances !== previous.instances) refreshSoon()
    }),
    useJobs.subscribe((state, previous) => {
      if (state.jobs !== previous.jobs || state.isPaused !== previous.isPaused || state.limits !== previous.limits)
        refreshSoon()
    })
  ]
  return () => {
    clearInterval(pulse)
    clearTimeout(timer)
    for (const stop of stops) stop()
  }
}
