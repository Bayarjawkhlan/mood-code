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
  closeSession,
  deleteThread,
  newThreadChoice,
  projectThreadChoice,
  removeQueued,
  sendPrompt,
  usableChoice
} from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Project, Thread, ThreadWorktree } from '@/features/workspace/types'
import { settleThread } from '@/features/workspace/utils'
import { worktreeSlug } from '@/features/worktrees/names'
import {
  createThreadWorktree,
  defaultBase,
  hasHadWorktree,
  removeThreadWorktree,
  restoreWorktree
} from '@/features/worktrees/utils'
import { ipc } from '@/lib/ipc'
import { worksForJob } from './asker'
import { forgetRest, watchRest } from './at-rest'
import { watchBreakdown } from './breakdown'
import { LIVE_CHANGES_MS, PULSE_MS, REFRESH_MS, USAGE_READ_MS } from './constants'
import { useJobDialogs } from './dialogs'
import { accountOfThread, boardOf, factoryState, hasHandedIn, jobTree, nextSteps, waitsForPlan } from './engine'
import type { Board, JobStep, JobsWorld } from './engine'
import { jobFacts, withReviews } from './facts'
import { cancelStale, forgetGateWork, gateWork, pinStart, readChange, takeGateStep } from './gatekeeper'
import { canBeReadOnly, dropHelperThreads, noReviewer, reviewersFor, usualChoice } from './helpers'
import { whyNotAlone } from './land'
import { forgetLanes, isLanding, landRulesOf, landingBase, landingNow, runLanes } from './landing'
import { highUsage, overLimit, spentOf } from './limits'
import type { LimitKind } from './limits'
import { tellAbout } from './notices'
import {
  changeJob as change,
  errorText,
  findJob,
  findThread,
  freshTries,
  onRefresh,
  onSave,
  outdated,
  save,
  threadsNow
} from './now'
import { overlapsOf } from './overlaps'
import {
  askHandInPrompt,
  askPlanPrompt,
  goOnPrompt,
  handInFromReply,
  jobPrompt,
  planApprovedPrompt,
  planFromReply,
  planReturnedPrompt,
  reopenPrompt,
  reportFromReply,
  wrapUpPrompt
} from './prompts'
import { isAuto, recipeOf } from './recipes'
import { isCoveredBy, isReadable, readRemains } from './remains'
import type { JobRemains } from './remains'
import { watchPrMentions } from './ship'
import { readsWeb, useJobs, withEvent } from './store'
import type { HandIn, Job, JobFacts, JobRequest, JobView, Recipe } from './types'

// The engine says what is and what comes next; this file does it. Every start goes through `begin`, which is the only
// place a job gets an agent.

const store = () => useJobs.getState()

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
      add(threadId, {
        kind: 'question',
        text: asked[0]?.question ?? '',
        since: sinceOf(key, now)
      })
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
  return kept ? accountOfThread(kept) : (startChoiceOf(job)?.instanceId ?? null)
}

const startChoiceOf = (job: Job) => {
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === job.projectId)
  return project ? usableChoice(job.choice ?? projectThreadChoice(project, Date.now())) : null
}

// What the job's agent may do without asking, now or once it starts.
export const accessOf = (job: Job) => (findThread(job.threadId)?.choice ?? startChoiceOf(job))?.access ?? 'supervised'

export const sharedProjects = () => new Set([...isSharedByProject].flatMap(([id, isShared]) => (isShared ? [id] : [])))

const highUsageNow = (choice: ModelChoice) => {
  const usage = useProviders.getState().usage[choice.instanceId]
  return usage ? highUsage(usage, choice, { stopAt: store().usageStopAt, now: Date.now() }) : null
}

const usageRead = new Map<string, number>()

// Accounts the factory uses or is about to use. Nobody has the usage page open at night.
const readUsage = (views: ReadonlyMap<string, JobView>) => {
  if (store().isPaused) return
  const now = Date.now()
  const accounts = new Set(
    store().jobs.flatMap((job) => {
      const column = views.get(job.id)?.column
      return column === 'implementing' || column === 'waiting' ? (accountOf(job) ?? []) : []
    })
  )
  for (const id of accounts) {
    if (now - (usageRead.get(id) ?? 0) < USAGE_READ_MS) continue
    usageRead.set(id, now)
    void useProviders.getState().refreshUsage(id)
  }
}

// Whether a job that starts now gets an agent that can only read, in the project folder. Any other agent could write
// there whatever it is told, so it gets a worktree even for research.
const startsReadOnly = (job: Pick<Job, 'recipe' | 'kind'>, choice: ModelChoice | null) =>
  isAuto({ id: job.recipe }) && job.kind === 'research' && choice !== null && canBeReadOnly(choiceProvider(choice))

export const readsOnly = (job: Job) =>
  job.isReadOnly || (findThread(job.threadId) === undefined && startsReadOnly(job, startChoiceOf(job)))

const builderOf = (job: Job): ModelChoice | null => {
  const thread = findThread(job.threadId)
  if (!thread) return startChoiceOf(job)
  const instance = useProviders.getState().instances.find(({ id }) => id === accountOfThread(thread))
  return thread.choice ?? (instance ? usualChoice(instance) : null)
}

// Theirs in the recipe goes before the one for all jobs.
const pickedReviewer = (recipe: Recipe): ModelChoice | null => {
  if (recipe.reviewer) return recipe.reviewer
  const { jobReviewer, jobReviewerModel } = useSettings.getState()
  if (jobReviewer === '') return null
  const instance = useProviders.getState().instances.find(({ id }) => id === jobReviewer)
  const usual = instance ? usualChoice(instance) : { ...newThreadChoice(), instanceId: jobReviewer }
  return jobReviewerModel === '' ? usual : { ...usual, model: jobReviewerModel, effort: null }
}

const reviewersOf = (job: Job, recipes: ReadonlyArray<Recipe>) => ({
  builder: builderOf(job),
  picked: pickedReviewer(recipeOf(job, recipes))
})

const worldNow = (): JobsWorld => {
  const now = Date.now()
  const { jobs, isPaused, limits, recipes, checks, checksAtOnce } = store()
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
    readsOnly,
    recipeOf: (job) => recipeOf(job, recipes),
    commandOf: (job) => (job.projectId === null ? null : (checks[job.projectId]?.command ?? null)),
    overLimitOf: (job) => overLimit(job, factsOf(job, now) ?? job.facts),
    highUsageOf: (job) => {
      const choice = findThread(job.threadId)?.choice ?? startChoiceOf(job)
      return choice && highUsageNow(choice)
    },
    highUsageFor: highUsageNow,
    ...gateWork(),
    landing: landingNow(),
    checksAtOnce,
    reviewersOf: (job) => reviewersFor(reviewersOf(job, recipes), useProviders.getState()),
    noReviewerFor: (job) => noReviewer(reviewersOf(job, recipes), useProviders.getState()),
    sharedProjects: sharedProjects()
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
  if (tree.length === 0 || job.startedAt === null) return null
  const readers = threadsNow().filter(({ helper }) => helper?.role === 'review' && helper.jobId === job.id)
  return withReviews(jobFacts(tree, { since: job.startedAt, now, waits: job.waits }), readers, job.readSpent)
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
  const overlaps = keepSame(state.overlaps, overlapsNow(world, views))
  const next = factoryState(world, board)
  const factory = isSame(state.factory, next) ? state.factory : next
  if (
    views === state.views &&
    liveFacts === state.liveFacts &&
    factory === state.factory &&
    overlaps === state.overlaps
  )
    return
  const before = state.views
  useJobs.setState({ views, liveFacts, factory, overlaps })
  if (views !== before) tellAbout(world.jobs, before, views, landsAlone)
}

const landsAlone = (job: Job) => {
  const rules = landRulesOf(job)
  return rules.mode !== 'ask' && !store().isPaused && whyNotAlone(job, rules) === null
}

// Starting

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

const jobBranch = (prefix: string, title: string, tail: string) => `${prefix.trim()}job/${worktreeSlug(title, tail)}`

const baseOf = async (project: Project) => {
  const branches = await ipc.gitBranches(project.path)
  const night = landingBase(project.id)
  if (night !== null && branches.branches.some((branch) => branch.name === night)) return night
  const base = defaultBase(branches)
  if (base === null) throw new Error(t`The project has no commit yet, so there is nothing to start a branch from.`)
  return base
}

// What was found out about work that is not there any more.
const NO_RESULTS = {
  change: null,
  check: null,
  review: null,
  plan: null,
  note: null,
  ...freshTries,
  hadObjection: false
}

class FolderBusyError extends Error {}

const isWanted = (jobId: string) => findJob(jobId)?.phase.kind === 'running'

// The thread and its worktree are saved with the job before any agent starts, so a crash leaves nothing unaccounted.
const openThread = async (job: Job): Promise<string | null> => {
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === job.projectId)
  if (!project) throw new Error(t`Its project was removed. Give the job another one.`)
  const isRepo = await askGit(project)
  const choice = usableChoice(job.choice ?? projectThreadChoice(project, Date.now()))
  const isReadOnly = startsReadOnly(job, choice)
  if (!isRepo && !isReadOnly) refuseIfShared(project, job)
  const worktree = isRepo && !isReadOnly ? await freshWorktree(project, job) : null
  if (!isWanted(job.id)) return null
  const thread = newThread(job, project, choice, worktree)
  useWorkspace.getState().addThread(thread)
  change(job.id, (current) => ({
    ...current,
    ...NO_RESULTS,
    threadId: thread.id,
    baseCommit: null,
    bringsOthers: false,
    readSpent: null,
    isReadOnly,
    work: worktree && workIn(worktree)
  }))
  try {
    if (worktree) await makeWorktree(job.id, thread, project)
  } catch (error) {
    deleteThread(thread.id)
    change(job.id, (current) => ({ ...current, ...NO_THREAD }))
    throw error
  }
  if (isWanted(job.id)) return thread.id
  deleteThread(thread.id)
  change(job.id, (current) => ({ ...current, ...NO_THREAD }))
  return null
}

const NO_THREAD = { threadId: null, work: null, isReadOnly: false }

const freshWorktree = async (project: Project, job: Job): Promise<ThreadWorktree> => ({
  base: await baseOf(project),
  branch: jobBranch(useSettings.getState().worktreeBranchPrefix, job.title, newId()),
  path: null,
  root: null
})

const workIn = ({ base, branch }: ThreadWorktree) => ({ base, branch, path: null })

const refuseIfShared = (project: Project, job: Job) => {
  if (boardNow().world.jobs.some((other) => other.id !== job.id && usesFolderOf(project.id, other)))
    throw new FolderBusyError(t`Another job works in this project’s folder, and without Git they would share it.`)
}

// The thread stays, and with it what was read, spent and said. Only its session is new, because a session belongs to the
// folder it began in. Each step can be taken again after a quit, and `move` stays until the new session has its prompt.
const leaveProjectFolder = async (job: Job, thread: Thread) => {
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === job.projectId)
  if (!project) throw new Error(t`Its project was removed. Give the job another one.`)
  const { updateThread } = useWorkspace.getState()
  await closeSession(thread.id)
  if (thread.worktree?.path == null) {
    if (await askGit(project)) {
      const worktree = await freshWorktree(project, job)
      updateThread(thread.id, { worktree })
      change(job.id, (current) => ({ ...current, baseCommit: null, work: workIn(worktree) }))
      try {
        await makeWorktree(job.id, { ...thread, worktree }, project)
      } catch (error) {
        updateThread(thread.id, { worktree: undefined })
        change(job.id, (current) => ({ ...current, work: null }))
        throw error
      }
    } else refuseIfShared(project, job)
  }
  updateThread(thread.id, { externalId: null, pendingStart: null })
  change(job.id, (current) => ({ ...current, isReadOnly: false }))
}

const usesFolderOf = (projectId: string, job: Job) => {
  const thread = findThread(job.threadId)
  return (
    job.projectId === projectId &&
    thread !== undefined &&
    thread.worktree === undefined &&
    !job.isReadOnly &&
    store().views.get(job.id)?.isOpen === true
  )
}

const makeWorktree = async (jobId: string, thread: Thread, project: Project) => {
  const base = thread.worktree?.base
  // Jobs merged here but not pushed yet are what the next wave builds on. A landing branch is made here, so one of that
  // name on the remote is another one. A rule may not bring the remote's commits to the owner's branch, so a job it is
  // to merge starts without them.
  const isLocal =
    (store().landModes[project.id] ?? 'ask') !== 'ask' ||
    store().nights.some((night) => night.projectId === project.id && night.branch === base)
  const path = await createThreadWorktree(thread, project, {
    isShown: false,
    remote: isLocal ? 'never' : 'whenAhead'
  })
  const made = findThread(thread.id)?.worktree
  change(jobId, (current) => ({
    ...current,
    work: current.work && {
      ...current.work,
      branch: made?.branch ?? current.work.branch,
      path
    }
  }))
  await pinStart(jobId)
}

// A job whose worktree was removed would go on in the project folder; it gets a new one from its own branch instead.
const ensureWorktree = async (job: Job, thread: Thread) => {
  const { work } = job
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === job.projectId)
  if (!work || !project || thread.worktree?.path != null) return
  if (thread.removedWorktree?.exact) {
    const { path } = await restoreWorktree(thread.id, project, thread.removedWorktree)
    const branch = findThread(thread.id)?.worktree?.branch ?? work.branch
    change(job.id, (current) => ({ ...current, work: { ...work, branch, path } }))
    return
  }
  const branches = await ipc.gitBranches(project.path)
  const from = branches.branches.some((branch) => branch.name === work.branch) ? work.branch : work.base
  const branch = jobBranch(useSettings.getState().worktreeBranchPrefix, job.title, newId())
  const worktree = { base: from, branch, path: null, root: null }
  useWorkspace.getState().updateThread(thread.id, { worktree })
  change(job.id, (current) => ({
    ...current,
    work: { ...work, branch, path: null }
  }))
  await makeWorktree(job.id, { ...thread, worktree }, project)
  const made = findThread(thread.id)?.worktree
  if (made) useWorkspace.getState().updateThread(thread.id, { worktree: { ...made, base: work.base } })
}

const rulesOf = (job: Job) => {
  const { recipes, checks } = store()
  return {
    recipe: recipeOf(job, recipes),
    command: job.projectId === null ? null : (checks[job.projectId]?.command ?? null)
  }
}

const placeOf = (thread: Thread) => ({
  branch: thread.worktree?.branch ?? null,
  base: thread.worktree?.base ?? null,
  readsWeb: readsWeb(thread.id)
})

const relativeTo = (path: string, folder: string) =>
  path === folder ? '.' : path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path

const withFiles = (text: string, job: Job) => {
  if (job.files.length === 0) return text
  const folder = useWorkspace.getState().projects.find((project) => project.id === job.projectId)?.path ?? ''
  const lines = job.files.map((file) => `- ${relativeTo(file.path, folder)}${file.isDir ? '/' : ''}`)
  return `${text}\n\n## Attached files\n\n${lines.join('\n')}`
}

type Begin = {
  // What the agent is told when its thread already knows the job.
  text: string | null
  event: {
    kind: 'started' | 'wentOn' | 'reopened' | 'planApproved' | 'planReturned'
    text: string | null
  } | null
  clearsHandIn: boolean
  // By the user's word it gets all its rounds of fixes again.
  isByHand: boolean
}

// By the user's word its agent gets all its rounds, its time and its tokens again.
const newGrant = (job: Job) => ({ ...freshTries, granted: spentOf(factsOf(job, Date.now()) ?? job.facts) })

// What the user asks for now is newer than the Research they once picked, so its agent may ask for a worktree.
const freeKind = ({ isReadOnly, kindBy }: Job): Partial<Job> =>
  isReadOnly && kindBy === 'user' ? { kindBy: 'guess' } : {}

const isBusy = (jobId: string) => launching.has(jobId) || boardNow().board.views.get(jobId)?.isOpen === true

// Resolves to whether an agent works on the job now. A start that fails puts the job back where it was.
const begin = async (jobId: string, { text, event, clearsHandIn, isByHand }: Begin): Promise<boolean> => {
  const before = findJob(jobId)
  if (!before || isBusy(jobId)) return false
  launching.add(jobId)
  const now = Date.now()
  change(jobId, (job) => {
    const next: Job = {
      ...job,
      phase: { kind: 'running', at: now },
      wave: job.wave ?? (job.startAt === null ? runningWave(job) : null),
      startError: null,
      handInAskedAt: null,
      ...(clearsHandIn && outdated(job)),
      ...(event?.kind === 'reopened' && freeKind(job)),
      ...(isByHand && newGrant(job)),
      interruptions: event === null || event.kind === 'wentOn' ? job.interruptions : 0,
      startedAt: job.startedAt ?? now,
      endedAt: null
    }
    return event ? withEvent(next, event.kind, now, event.text) : next
  })
  refreshNow()
  await save()
  try {
    const kept = findThread(before.threadId)
    const threadId = kept ? kept.id : await openThread(before)
    if (threadId === null) return false
    if (kept && before.move) await leaveProjectFolder(before, kept)
    else if (kept) await ensureWorktree(before, kept)
    await save()
    const job = findJob(jobId)
    const thread = findThread(threadId)
    if (!job || !thread || !isWanted(jobId)) return false
    const knowsJob =
      before.move === null && before.startedAt !== null && thread.items.some((item) => item.kind === 'user')
    // In the same step as the prompt, so what is on the disk has either the findings or the prompt that holds them.
    const { move } = job
    if (move) change(jobId, (current) => withEvent({ ...current, move: null }, 'moved', Date.now(), move.why))
    sendPrompt(thread.id, {
      text: knowsJob && text !== null ? text : withFiles(jobPrompt(job, placeOf(thread), rulesOf(job)), job),
      images: knowsJob ? [] : job.images,
      ...worksForJob(job)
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
      if (isRefused)
        return {
          ...back,
          phase: before.phase,
          wave: before.wave,
          timeline: before.timeline
        }
      const failedAt = Date.now()
      return withEvent(
        {
          ...back,
          phase: { ...before.phase, at: failedAt },
          startError: reason
        },
        'startFailed',
        failedAt,
        reason
      )
    })
    toast.error(t`Could not start the job`, {
      description: `${before.title}: ${reason}`
    })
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
  begin(jobId, {
    text: null,
    event: { kind: 'started', text: null },
    clearsHandIn: true,
    isByHand: true
  })

// It is told once the new session has its prompt, whichever start gets that far after a quit.
const moveJobOut = (jobId: string) => begin(jobId, { text: null, event: null, clearsHandIn: false, isByHand: false })

// The work is handed in and only the check or the review is missing, so its agent has nothing to do.
export const checkAgain = (jobId: string) => {
  const now = Date.now()
  change(jobId, (job) => ({
    ...job,
    phase: { kind: 'running', at: Math.min(now, job.handIn?.at ?? now) },
    ...newGrant(job),
    change: null,
    check: null,
    review: null,
    interruptions: 0,
    endedAt: null
  }))
  refreshNow()
}

export const allowCheck = (jobId: string) => {
  change(jobId, (job) => ({
    ...job,
    checkYes: job.change && { tree: job.change.tree, at: job.change.at }
  }))
  refreshNow()
}

// By the owner's hand only, who has just read who asked. From here on it is their own job with their own access.
export const startAsMine = (jobId: string) => {
  change(jobId, (job) => (job.threadId === null ? { ...job, request: null, textBy: null } : job))
  return startJob(jobId)
}

// The user's word stands above the check and the review. What they said stays on the job.
export const takeAsIs = (jobId: string) => {
  const now = Date.now()
  change(jobId, (job) =>
    withEvent(
      {
        ...freezeFacts(job),
        phase: { kind: 'handedIn', at: now },
        endedAt: now
      },
      'tookAsIs',
      now
    )
  )
  refreshNow()
}

export const approvePlan = (jobId: string) => {
  const job = findJob(jobId)
  if (!job?.plan) return Promise.resolve(false)
  change(jobId, (current) => ({
    ...current,
    plan: current.plan && { ...current.plan, isApproved: true }
  }))
  return begin(jobId, {
    text: planApprovedPrompt(job),
    event: { kind: 'planApproved', text: null },
    clearsHandIn: true,
    isByHand: true
  })
}

export const returnPlan = (jobId: string, request: string) => {
  if (!findJob(jobId)?.plan) return Promise.resolve(false)
  change(jobId, (current) => ({ ...current, plan: null }))
  return begin(jobId, {
    text: planReturnedPrompt(request),
    event: { kind: 'planReturned', text: request.trim() },
    clearsHandIn: true,
    isByHand: true
  })
}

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
  if (hasHandedIn(job, thread) && (job.phase.kind === 'running' || job.phase.kind === 'paused')) {
    checkAgain(jobId)
    return Promise.resolve(true)
  }
  if (isByHand) change(jobId, (current) => ({ ...current, interruptions: 0 }))
  return begin(jobId, {
    text: goOnPrompt(whyItStopped(job, thread)),
    event: { kind: job.startedAt === null ? 'started' : 'wentOn', text: null },
    clearsHandIn: true,
    isByHand
  })
}

export const reopenJob = (jobId: string, request: string) => {
  const job = findJob(jobId)
  if (!job || !findThread(job.threadId)) return Promise.resolve(false)
  return begin(jobId, {
    text: reopenPrompt(request, job),
    event: { kind: 'reopened', text: request.trim() },
    clearsHandIn: true,
    isByHand: true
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

const freezeFacts = (job: Job): Job => ({
  ...job,
  facts: factsOf(job, Date.now()) ?? job.facts
})

export const pauseJob = (jobId: string) => {
  const now = Date.now()
  change(jobId, (job) =>
    withEvent(
      {
        ...freezeFacts(job),
        phase: { kind: 'paused', at: now, why: 'user' },
        handInAskedAt: null
      },
      'paused',
      now
    )
  )
  stopAgents(jobId)
  refreshNow()
}

const stopAtLimit = (jobId: string, what: LimitKind) => {
  const now = Date.now()
  change(jobId, (job) =>
    withEvent(
      { ...freezeFacts(job), phase: { kind: 'paused', at: now, why: what }, handInAskedAt: null },
      'hitLimit',
      now,
      what
    )
  )
  stopAgents(jobId)
  refreshNow()
}

// Stopped work goes to review as stopped, whatever state it is in.
export const stopForReview = (jobId: string) => {
  const now = Date.now()
  change(jobId, (job) =>
    withEvent(
      {
        ...freezeFacts(job),
        phase: { kind: 'stopped', at: now },
        endedAt: now
      },
      'stopped',
      now
    )
  )
  stopAgents(jobId)
  refreshNow()
  void countLines(jobId)
}

export const askForHandIn = (jobId: string) => {
  const job = findJob(jobId)
  if (!job || job.threadId === null) return
  change(jobId, (current) => withEvent({ ...current, handInAskedAt: Date.now() }, 'askedHandIn', Date.now()))
  sendPrompt(job.threadId, { text: wrapUpPrompt(job), images: [], ...worksForJob(job) })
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

export const throwAwayWork = async (jobId: string, shown: JobRemains, how?: { alsoBranch: boolean }) => {
  const problem = await dropWork(jobId, shown, how)
  if (problem !== null) toast.error(problem)
}

const isMergingNow = () => t`It is being merged right now.`

// Resolves to why it stays. A worktree that Git cannot read stays too.
const dropWorktree = async (job: Pick<Job, 'threadId' | 'projectId'>, shown: JobRemains): Promise<string | null> => {
  const remains = await readRemains(job)
  if (remains && !isReadable(remains)) {
    const { problem } = remains
    return t`Git could not read its worktree, so its work was kept: ${problem}`
  }
  if (remains && !isCoveredBy(remains, shown)) return t`Its worktree changed since you looked, so its work was kept.`
  if (job.threadId === null || !findThread(job.threadId)?.worktree) return null
  const problem = await removeThreadWorktree(job.threadId, { force: true, shown: shown.fingerprint })
  return problem === null ? null : t`Its worktree could not be deleted, so its work was kept: ${problem}`
}

// Deletes the worktree with what is not committed. Commits stay on the branch, and the thread stays, settled. Resolves
// to why something of it was kept.
export const dropWork = async (
  jobId: string,
  shown: JobRemains,
  { alsoBranch = false } = {}
): Promise<string | null> => {
  if (landingNow().has(jobId)) return isMergingNow()
  const { threadId, projectId = null } = findJob(jobId) ?? {}
  takeOffQueue(jobId)
  if (threadId == null) return null
  if (!(await agentsStopped(threadId))) return t`The agent did not stop in time, so its work was kept.`
  const problem = await dropWorktree({ threadId, projectId }, shown)
  if (problem !== null) return problem
  const kept = alsoBranch && projectId !== null ? await deleteBranch(projectId, shown) : null
  change(jobId, (job) => ({
    ...job,
    ...NO_THREAD,
    move: null,
    baseCommit: null,
    bringsOthers: false,
    readSpent: null,
    handIn: null,
    lastHandIn: null,
    ...NO_RESULTS,
    facts: null,
    startedAt: null,
    interruptions: 0
  }))
  settleThread(threadId, true)
  refreshNow()
  return kept
}

// Takes only the commits the user read by name: a branch that moved since then stays.
const deleteBranch = async (projectId: string, { branch, only }: JobRemains): Promise<string | null> => {
  const root = useWorkspace.getState().projects.find((project) => project.id === projectId)?.path
  const [tip] = only
  if (root === undefined || !tip) return null
  try {
    if (await ipc.jobBranchDelete(root, branch, tip.commit)) return null
    return t`The branch ${branch} changed since you looked, so it was kept.`
  } catch (error) {
    const why = errorText(error)
    return t`The branch ${branch} was kept: ${why}`
  }
}

export const throwAwayBranch = async (jobId: string, shown: JobRemains) => {
  const problem = await dropBranch(jobId, shown)
  if (problem !== null) toast.error(problem)
  return problem === null
}

// For a job that is finished without its work. Resolves to why something of it was kept.
export const dropBranch = async (jobId: string, shown: JobRemains): Promise<string | null> => {
  const job = findJob(jobId)
  if (!job || job.threadId === null || job.projectId === null) return t`It has no branch of its own.`
  if (landingNow().has(jobId) || isLanding(job)) return isMergingNow()
  if (store().views.get(jobId)?.isOpen) return t`Its agent still works.`
  // A rule that is on could begin to merge it while its worktree goes.
  change(jobId, (current) => ({ ...current, isHeldBack: true }))
  return (await dropWorktree(job, shown)) ?? deleteBranch(job.projectId, shown)
}

// After an end

// Stopped work never passes the gate, which reads the change of the rest.
const countLines = async (jobId: string) => {
  const job = findJob(jobId)
  if (!job || findThread(job.threadId)?.worktree?.path == null) return
  const { problem, added, removed, fileCount } = await readChange(job)
  if (problem === null)
    change(jobId, (current) =>
      current.facts
        ? {
            ...current,
            facts: { ...current.facts, added, removed, files: fileCount }
          }
        : current
    )
}

const markHandedIn = (jobId: string) => {
  const endedAt = findThread(findJob(jobId)?.threadId ?? null)?.lastTurnEndedAt ?? Date.now()
  change(jobId, (job) => {
    const facts = factsOf(job, Date.now()) ?? job.facts
    const counted =
      facts && job.change?.tree != null
        ? {
            added: job.change.added,
            removed: job.change.removed,
            files: job.change.fileCount
          }
        : {}
    return {
      ...job,
      facts: facts && { ...facts, ...counted },
      phase: { kind: 'handedIn', at: Date.now() },
      endedAt
    }
  })
}

const askOnce = (jobId: string) => {
  const job = findJob(jobId)
  const thread = findThread(job?.threadId ?? null)
  if (!job || !thread) return
  const now = Date.now()
  change(jobId, (current) => withEvent({ ...current, handInAskedAt: now }, 'askedHandIn', now))
  const isPlanDue = waitsForPlan(job, recipeOf(job, store().recipes))
  sendPrompt(thread.id, {
    text: isPlanDue ? askPlanPrompt() : askHandInPrompt(job),
    images: [],
    ...worksForJob(job)
  })
}

const savingReports = new Set<string>()

// The turn whose reply was tried last. One that could not be saved is not tried for ever: its agent is asked instead.
const triedReplies = new Map<string, number>()

// Without a report there would be nothing to read, so such a hand-in is none and the agent is asked for one.
const handInWithReport = (jobId: string, handIn: HandIn, report: string | null) => {
  if (report === null || triedReplies.get(jobId) === handIn.at) return
  triedReplies.set(jobId, handIn.at)
  savingReports.add(jobId)
  ipc
    .jobReportSave(jobId, report)
    .then(
      () =>
        change(jobId, (job) =>
          job.handIn === null && job.phase.kind === 'running'
            ? withEvent({ ...job, handIn, report: { at: handIn.at, chars: report.length } }, 'handedIn', handIn.at)
            : job
        ),
      (error: unknown) => toast.error(t`Could not save the report`, { description: errorText(error) })
    )
    .finally(() => {
      savingReports.delete(jobId)
      refreshSoon()
    })
}

// An agent without Mood Code's tools hands in, or sends its plan, with its words.
const readReply = (view: JobView | undefined, job: Job): ((job: Job) => Job) | null => {
  const isIdle = view?.isOpen === false && job.phase.kind === 'running' && job.handIn === null
  const thread = isIdle ? findThread(job.threadId) : undefined
  if (thread?.lastTurnStatus !== 'done') return null
  const reply = finalReply(thread.items)
  const at = thread.lastTurnEndedAt ?? Date.now()
  if (waitsForPlan(job, recipeOf(job, store().recipes))) {
    const text = job.plan === null ? planFromReply(reply) : null
    return text === null ? null : (current) => withPlan(current, text, at)
  }
  const handIn = handInFromReply(reply, at)
  if (handIn && job.isReadOnly) {
    handInWithReport(job.id, handIn, reportFromReply(reply))
    return null
  }
  return handIn && ((current) => withEvent({ ...current, handIn }, 'handedIn', at))
}

export const withPlan = (job: Job, text: string, at: number) =>
  withEvent({ ...job, plan: { at, text, isApproved: false }, handInAskedAt: null }, 'planned', at)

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
            // Written to by the user after it had ended: a new order.
            ...(current.phase.kind !== 'running' && { ...newGrant(current), ...freeKind(current) }),
            mayPush: current.phase.kind === 'finished' || current.mayPush,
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
    case 'move':
    case 'goOn':
      if (!areAccountsReady() || isAskedAbout(job.id)) return
      // Two jobs could start side by side in one folder before Git has said whether the project has any.
      if (job.projectId !== null && !isSharedByProject.has(job.projectId)) return
      if (step.type === 'move') void moveJobOut(job.id)
      else if (step.type === 'start') void (findThread(job.threadId) ? goOnJob(job.id) : startJob(job.id))
      else void goOnJob(job.id, { isByHand: false })
      return
    case 'askHandIn':
      if (areAccountsReady() && !savingReports.has(job.id)) askOnce(job.id)
      return
    case 'overLimit':
      stopAtLimit(job.id, step.what)
      return
    case 'handedIn':
      markHandedIn(job.id)
      return
    case 'sendBack':
    case 'review':
      if (areAccountsReady()) takeGateStep(step)
      return
    default:
      takeGateStep(step)
  }
}

// What the jobs at work have changed so far, for the warning about two of them on one file.

let lastLive = 0

let isReadingLive = false

const readLive = async (views: ReadonlyMap<string, JobView>) => {
  if (isReadingLive || Date.now() - lastLive < LIVE_CHANGES_MS) return
  const jobs = store().jobs.filter((job) => job.work !== null && views.get(job.id)?.isOpen === true)
  if (jobs.length === 0) return
  isReadingLive = true
  lastLive = Date.now()
  try {
    const found = new Map([...store().changedFiles].filter(([id]) => (views.get(id)?.column ?? 'done') !== 'done'))
    for (const job of jobs) {
      const { files, problem } = await readChange(job)
      if (problem === null) found.set(job.id, files)
    }
    useJobs.setState({ changedFiles: keepSame(store().changedFiles, found) })
  } finally {
    isReadingLive = false
  }
}

const overlapsNow = ({ jobs }: Pick<JobsWorld, 'jobs'>, views: ReadonlyMap<string, JobView>) => {
  const changed = new Map(store().changedFiles)
  for (const { id, change: last } of jobs) if (last && !changed.has(id)) changed.set(id, last.files)
  return overlapsOf({ jobs, views, changed })
}

const noteWaits = (views: ReadonlyMap<string, JobView>) => {
  const now = Date.now()
  let hasNoted = false
  for (const { id, waits } of store().jobs) {
    const view = views.get(id)
    const isAsking = view?.isOpen === true && view.group === 'needsYou' && !view.worksBeside
    const isNoted = waits.at(-1)?.to === null
    if (isAsking === isNoted) continue
    hasNoted = true
    change(id, (job) => ({
      ...job,
      waits: isAsking
        ? [...job.waits, { from: now, to: null }]
        : job.waits.map((wait) => (wait.to === null ? { ...wait, to: now } : wait))
    }))
  }
  return hasNoted
}

let timer: ReturnType<typeof setTimeout> | undefined
let isRefreshing = false
let isAskedAgain = false
let lastRefresh = 0

const refreshOnce = () => {
  const { world, board } = boardNow()
  let hasRead = false
  for (const job of world.jobs) {
    const read = readReply(board.views.get(job.id), job)
    if (!read) continue
    hasRead = true
    change(job.id, read)
  }
  if (hasRead) return null
  for (const { projectId, phase } of world.jobs)
    if (projectId !== null && phase.kind !== 'finished' && !isSharedByProject.has(projectId)) learnAboutGit(projectId)
  publish(world, board)
  watchRest()
  // The steps below were worked out with the hours still counted.
  if (noteWaits(board.views)) return null
  readUsage(board.views)
  cancelStale(world.jobs, board)
  watchBreakdown()
  void readLive(board.views)
  const { steps, wakeAt } = nextSteps(world, board)
  for (const step of steps) take(step)
  runLanes({ now: world.now, isPaused: world.isPaused, jobs: store().jobs, views: board.views })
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

const refreshSoon = () => {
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
    // A clock that was set back must not put it off for hours.
    Math.min(REFRESH_MS, Math.max(0, REFRESH_MS - (Date.now() - lastRefresh)))
  )
}

const REFRESHING_KEYS = [
  'jobs',
  'isPaused',
  'limits',
  'usageStopAt',
  'recipes',
  'checks',
  'checksAtOnce',
  'breakdown',
  'landModes',
  'nights',
  'merges'
] as const

// Readers whose job or plan is gone, and planners of a run before this one.
const dropLostHelpers = () => {
  const { jobs, breakdown } = store()
  const ids = new Set(jobs.map((job) => job.id))
  dropHelperThreads(({ id, helper }) =>
    helper.role === 'plan' ? id !== breakdown?.threadId : helper.jobId === null || !ids.has(helper.jobId)
  )
}

// `saveState` writes the app state; the module that does it imports this feature, so it is passed in.
export const watchJobs = (saveState: () => Promise<void>) => {
  onSave(saveState)
  onRefresh(refreshNow)
  dropLostHelpers()
  refreshNow()
  const pulse = setInterval(refreshNow, PULSE_MS)
  const stopMentions = watchPrMentions()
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
      const isTold = REFRESHING_KEYS.some((key) => state[key] !== previous[key])
      if (isTold) refreshSoon()
    })
  ]
  return () => {
    clearInterval(pulse)
    clearTimeout(timer)
    for (const stop of stops) stop()
    forgetGateWork()
    usageRead.clear()
    forgetLanes()
    forgetRest()
    stopMentions()
  }
}
