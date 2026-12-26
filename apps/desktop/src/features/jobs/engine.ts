import { askerName } from '@/features/bots/caps'
import type { ModelChoice } from '@/features/models/types'
import { continuesLater } from '@/features/orchestration/views'
import { SETTLE_DELAY_MS } from '@/features/schedules/constants'
import type { Thread } from '@/features/workspace/types'
import type { Access } from '@/lib/ipc'
import { needsYesToCheck, outsiderName, outsiderOf } from './asker'
import {
  APPROVAL_WAIT_MS,
  LIMIT_PROBE_MS,
  LIMIT_RETRY_MS,
  MISSED_AFTER_MS,
  REVIEW_LIMIT_MS,
  STOP_GRACE_MS
} from './constants'
import { gateOf, isCheckAllowed } from './gate'
import type { Gate } from './gate'
import type { HighUsage, LimitKind } from './limits'
import { hasStage } from './recipes'
import type { FactoryLimits, Job, JobGroup, JobReason, JobRequest, JobStage, JobView, Recipe, StuckWhy } from './types'

// Everything the board shows and everything the factory does next is worked out here from what it is given. Nothing
// reads a store or a clock, and no column is ever saved.

export type JobsWorld = {
  now: number
  jobs: ReadonlyArray<Job>
  threads: ReadonlyArray<Thread>
  requests: ReadonlyMap<string, ReadonlyArray<JobRequest>>
  // A sub-thread's result is on its way back to this thread and will start it again.
  hasMail: (threadId: string) => boolean
  // Jobs whose thread or worktree is being made right now.
  launching: ReadonlySet<string>
  isPaused: boolean
  limits: FactoryLimits
  // Projects without Git: their jobs share one folder.
  sharedProjects: ReadonlySet<string>
  // The job's agent cannot write, or will not be able to once it starts.
  readsOnly: (job: Job) => boolean
  // The provider account the job's agent runs on, or would start on.
  accountOf: (job: Job) => string | null
  recipeOf: (job: Job) => Recipe
  // The check the user confirmed for the job's project.
  commandOf: (job: Job) => string | null
  // The limit of its own that the job has reached, and an account used beyond what the factory may use.
  overLimitOf: (job: Job) => LimitKind | null
  highUsageOf: (job: Job) => HighUsage | null
  highUsageFor: (choice: ModelChoice) => HighUsage | null
  // Jobs whose change is read from Git, or whose check runs, right now.
  looking: ReadonlySet<string>
  checking: ReadonlySet<string>
  // Jobs whose branch is merged right now.
  landing: ReadonlySet<string>
  checksAtOnce: number
  // What could review the job without being able to write, the best first.
  reviewersOf: (job: Job) => ReadonlyArray<ModelChoice>
  // Said when there is none.
  noReviewerFor: (job: Job) => JobReason
}

type ThreadIndex = {
  byId: Map<string, Thread>
  children: Map<string, Array<Thread>>
}

const indexes = new WeakMap<ReadonlyArray<Thread>, ThreadIndex>()

const indexOf = (threads: ReadonlyArray<Thread>): ThreadIndex => {
  const known = indexes.get(threads)
  if (known) return known
  const index: ThreadIndex = { byId: new Map(), children: new Map() }
  for (const thread of threads) {
    index.byId.set(thread.id, thread)
    const parentId = thread.parent?.threadId
    if (parentId === undefined) continue
    const siblings = index.children.get(parentId)
    if (siblings) siblings.push(thread)
    else index.children.set(parentId, [thread])
  }
  indexes.set(threads, index)
  return index
}

export const jobTree = (threads: ReadonlyArray<Thread>, threadId: string | null): Array<Thread> => {
  const { byId, children } = indexOf(threads)
  const root = threadId === null ? undefined : byId.get(threadId)
  if (!root) return []
  const tree = [root]
  const seen = new Set([root.id])
  for (const member of tree) {
    for (const child of children.get(member.id) ?? []) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      tree.push(child)
    }
  }
  return tree
}

// How far back an unanswered card can sit: the agent waits inside the call that made it.
const CONFIRM_WINDOW = 12

const asksToConfirm = (thread: Thread) =>
  thread.turnStartedAt !== null &&
  thread.items
    .slice(-CONFIRM_WINDOW)
    .some((item) => (item.kind === 'threadHandoff' || item.kind === 'automationProposal') && item.status === 'asking')

type TreeState = {
  thread: Thread | undefined
  isOpen: boolean
  // When the newest turn in the tree started; it tells a turn that is being stopped from one started since.
  turnAt: number
  isSettling: boolean
  settledAt: number
  // When the last turn in the tree ended, whatever way it did.
  endedAt: number
  resumesAt: number | null
  request: JobReason | null
  // When an approval that is still young counts as waiting for the user.
  asksAt: number | null
  worksBeside: boolean
  subThreads: number
}

const asksNow = (member: Thread, world: JobsWorld) =>
  asksToConfirm(member) ||
  (world.requests.get(member.id) ?? []).some(
    ({ kind, since }) => kind === 'question' || since + APPROVAL_WAIT_MS <= world.now
  )

// Blocked inside a call until a sub-thread is done, which may be the one that asks.
const waitsInCall = ({ items }: Thread) => {
  const last = items.at(-1)
  return last?.kind === 'tool' && last.output === null && last.name.endsWith('thread_wait')
}

const requestOf = (tree: ReadonlyArray<Thread>, world: JobsWorld): Pick<TreeState, 'request' | 'asksAt'> => {
  let asksAt: number | null = null
  let approval: JobReason | null = null
  let confirm: JobReason | null = null
  for (const member of tree) {
    if (asksToConfirm(member)) confirm = { kind: 'confirm' }
    for (const request of world.requests.get(member.id) ?? []) {
      if (request.kind === 'question')
        return {
          request: { kind: 'question', text: request.text },
          asksAt: null
        }
      const at = request.since + APPROVAL_WAIT_MS
      if (at <= world.now) approval ??= { kind: 'approval', tool: request.tool }
      else asksAt = Math.min(asksAt ?? Infinity, at)
    }
  }
  return { request: approval ?? confirm, asksAt }
}

const treeState = (job: Pick<Job, 'threadId'>, world: JobsWorld): TreeState => {
  const tree = jobTree(world.threads, job.threadId)
  const [thread] = tree
  const none = { request: null, asksAt: null }
  if (!thread)
    return {
      thread,
      isOpen: false,
      turnAt: 0,
      isSettling: false,
      settledAt: 0,
      endedAt: 0,
      resumesAt: null,
      ...none,
      worksBeside: false,
      subThreads: 0
    }
  const turnAt = Math.max(0, ...tree.map((member) => member.turnStartedAt ?? 0))
  const isWaitingForSlot = tree.some((member) => member.parent?.waiting === true)
  const isHandingOff = tree.some((member) => continuesLater(member) && member.limit?.resumeAt == null)
  // A failed or stopped turn leaves its queue for the user, so only a good one means more is coming.
  const hasNext = thread.lastTurnStatus === 'done' && (thread.queue.length > 0 || world.hasMail(thread.id))
  const isOpen = turnAt > 0 || isWaitingForSlot || isHandingOff || hasNext
  // A queued prompt, a sub-thread's result or the resume after a usage limit starts another turn right after one ends.
  const endedAt = Math.max(
    0,
    ...tree.map((member) => (member.lastTurnStatus === 'stopped' ? 0 : (member.lastTurnEndedAt ?? 0)))
  )
  const settledAt = endedAt + SETTLE_DELAY_MS
  const resumes = tree.flatMap((member) => member.limit?.resumeAt ?? [])
  return {
    thread,
    isOpen,
    turnAt,
    isSettling: !isOpen && thread.lastTurnStatus !== 'stopped' && settledAt > world.now,
    settledAt,
    endedAt: Math.max(0, ...tree.map((member) => member.lastTurnEndedAt ?? 0)),
    resumesAt: resumes.length === 0 ? null : Math.min(...resumes),
    ...(turnAt > 0 ? requestOf(tree, world) : none),
    worksBeside: tree.some(
      (member) => member.turnStartedAt !== null && !asksNow(member, world) && !waitsInCall(member)
    ),
    subThreads: tree.filter((member) => member.parent !== undefined && member.turnStartedAt !== null).length
  }
}

const isPutAway = (thread: Thread) => thread.settledAt !== null || thread.archivedAt !== null

const lastError = (thread: Thread) => {
  const notice = thread.items.findLast((item) => item.kind === 'notice' && item.tone === 'error')
  return notice?.kind === 'notice' ? (notice.text.split('\n')[0] ?? null) : null
}

const lastPromptAt = (thread: Thread) => {
  const prompt = thread.items.findLast((item) => item.kind === 'user')
  return prompt?.kind === 'user' ? (prompt.sentAt ?? 0) : 0
}

// A hand-in counts until something else is asked for. Words after it that fail or are stopped change nothing.
export const hasHandedIn = ({ handIn, phase }: Pick<Job, 'handIn' | 'phase'>, thread: Thread) =>
  handIn !== null && handIn.at >= Math.max(phase.kind === 'running' ? phase.at : 0, lastPromptAt(thread))

type Placed = Pick<JobView, 'column' | 'group' | 'reason'> &
  Partial<Pick<JobView, 'isOpen' | 'holdsSlot'>> & { gate?: Gate }

const needsYou = (reason: JobReason): Placed => ({
  column: 'waiting',
  group: 'needsYou',
  reason
})

const paused = (reason: JobReason): Placed => ({
  column: 'waiting',
  group: 'paused',
  reason
})

const finished = (how: Extract<JobReason, { kind: 'finished' }>['how']): Placed => ({
  column: 'done',
  group: 'finished',
  reason: { kind: 'finished', how }
})

const toReview = (reason: JobReason): Placed => ({
  column: 'done',
  group: 'toReview',
  reason
})

const implementing = (reason: JobReason | null): Placed => ({
  column: 'implementing',
  group: null,
  reason,
  isOpen: true,
  holdsSlot: true
})

const isReviewerOver = ({ review }: Job, threads: ReadonlyArray<Thread>) => {
  if (review === null) return false
  const reviewer = indexOf(threads).byId.get(review.threadId)
  if (!reviewer) return true
  return reviewer.turnStartedAt === null && reviewer.queue.length === 0 && (reviewer.lastTurnEndedAt ?? 0) >= review.at
}

const placeInGate = (job: Job, state: TreeState, world: JobsWorld): Placed => {
  const gate = gateOf(job, {
    now: world.now,
    recipe: world.recipeOf(job),
    command: world.commandOf(job),
    checkAsks: needsYesToCheck(job) && !isCheckAllowed(job) ? (outsiderName(job) ?? '') : null,
    since: Math.max(job.handIn?.at ?? 0, state.endedAt),
    isReviewerOver: isReviewerOver(job, world.threads)
  })
  switch (gate.kind) {
    case 'passed':
      return { ...toReview({ kind: 'handedIn' }), gate }
    case 'stuck':
      return { ...needsYou(gate.reason), gate }
    case 'check':
      return { ...implementing({ kind: 'checking' }), gate }
    case 'review':
    case 'reviewing':
      return {
        ...implementing({
          kind: 'reviewing',
          by: gate.kind === 'review' ? '' : (job.review?.by ?? '')
        }),
        gate
      }
    case 'look':
    case 'sendBack':
    case 'dropReviewer':
      return { ...implementing({ kind: 'lookingAtChanges' }), gate }
  }
}

// The recipe wants the user's yes to the plan, and there is none yet.
export const waitsForPlan = (job: Pick<Job, 'plan'>, recipe: Recipe) =>
  hasStage(recipe, 'plan') && recipe.planAsks && job.plan?.isApproved !== true

const placeAfterThread = (job: Job, thread: Thread, state: TreeState, world: JobsWorld): Placed => {
  if (isPutAway(thread)) return finished('settled')
  // However that turn ended, unless the user stopped it or the account has no room for another.
  if (job.move !== null && thread.lastTurnStatus !== 'stopped' && !thread.limit)
    return { ...implementing({ kind: 'moving' }), isOpen: state.isOpen }
  if (hasHandedIn(job, thread)) return placeInGate(job, state, world)
  switch (thread.lastTurnStatus) {
    case 'failed':
      if (!thread.limit) return needsYou({ kind: 'failed', text: lastError(thread) })
      return world.isPaused
        ? needsYou({ kind: 'usageLimit', resetsAt: thread.limit.resetsAt })
        : {
            column: 'waiting',
            group: 'planned',
            reason: { kind: 'accountLimit', at: null }
          }
    case 'stopped':
      return paused({ kind: 'stoppedInThread' })
    case 'done':
    case null:
      if (job.plan !== null && waitsForPlan(job, world.recipeOf(job))) return needsYou({ kind: 'planReady' })
      // It is asked once; the request is a turn of its own, so a later end means it answered without handing in.
      return job.handInAskedAt !== null && (thread.lastTurnEndedAt ?? 0) >= job.handInAskedAt
        ? needsYou({ kind: 'noHandIn' })
        : { ...implementing({ kind: 'handingIn' }), isOpen: state.isOpen }
  }
}

const limitOf = ({ limits }: Job, what: LimitKind) =>
  (what === 'time' ? limits.minutes : what === 'tokens' ? limits.tokens : limits.costUsd) ?? 0

const landReason = ({ landing, landed }: Job): JobReason | null => {
  if (landed) return { kind: 'landed', target: landed.target }
  if (!landing) return null
  const { problem, target } = landing
  return problem === null ? { kind: 'landing', target } : { kind: 'landStopped', problem, target }
}

// What stands in the way in the user's own checkout says nothing against the job, so it stays where it waits.
const isLandStuck = ({ landing }: Job) => landing?.problem != null && landing.problem.kind !== 'blocked'

const place = (job: Job, world: JobsWorld, state: TreeState): Placed => {
  if (world.launching.has(job.id)) return implementing({ kind: 'starting' })
  const { phase } = job
  const { thread } = state
  const isHeld = phase.kind !== 'running'
  const isStopping = isHeld && state.isOpen && state.turnAt <= phase.at && world.now - phase.at < STOP_GRACE_MS
  // Whatever was asked for last, an agent at work is an agent at work.
  if (state.isOpen && !isStopping) {
    if (state.request) return { ...needsYou(state.request), isOpen: true }
    return implementing(job.handInAskedAt !== null && !job.handIn ? { kind: 'handingIn' } : null)
  }
  if (!isStopping && !isHeld && state.isSettling) return implementing(null)
  if (state.resumesAt !== null && !isStopping)
    return {
      column: 'waiting',
      group: 'planned',
      reason: { kind: 'limit', at: state.resumesAt },
      holdsSlot: true
    }
  const stop = isStopping ? { isOpen: true, holdsSlot: true } : {}
  const isGone = job.threadId !== null && !thread
  if (job.startError !== null && (phase.kind === 'running' || phase.kind === 'paused'))
    return {
      ...needsYou({ kind: 'startFailed', text: job.startError }),
      ...stop
    }
  const reasonOr = (reason: JobReason | null): JobReason | null => (isStopping ? { kind: 'stopping' } : reason)
  switch (phase.kind) {
    case 'pending':
      return {
        column: 'pending',
        group: null,
        reason: reasonOr(
          job.projectId === null
            ? { kind: 'noProject' }
            : job.startError !== null
              ? { kind: 'startFailed', text: job.startError }
              : thread && thread.items.length > 0
                ? { kind: 'keepsWork' }
                : null
        ),
        ...stop
      }
    case 'queued':
      return {
        column: 'waiting',
        group: 'wave',
        reason: reasonOr(null),
        ...stop
      }
    case 'running':
      return thread ? placeAfterThread(job, thread, state, world) : needsYou({ kind: 'threadDeleted' })
    case 'paused':
      if (isGone) return needsYou({ kind: 'threadDeleted' })
      if (thread && isPutAway(thread) && !isStopping) return finished('settled')
      if (phase.why === 'time' || phase.why === 'tokens' || phase.why === 'cost')
        return { ...needsYou({ kind: 'overLimit', what: phase.why, limit: limitOf(job, phase.why) }), ...stop }
      if (phase.why === 'interrupted' && job.interruptions > 1) return needsYou({ kind: 'interruptedAgain' })
      return {
        ...paused(
          reasonOr({
            kind: phase.why === 'interrupted' ? 'interrupted' : 'paused'
          }) ?? { kind: 'paused' }
        ),
        ...stop
      }
    case 'stopped':
    case 'handedIn':
      if (world.landing.has(job.id)) return { ...toReview(landReason(job) ?? { kind: 'handedIn' }), isOpen: true }
      if (isGone) return finished('threadDeleted')
      if (thread && isPutAway(thread) && !isStopping) return finished('settled')
      if (!isStopping) {
        const reason = landReason(job)
        if (reason) return isLandStuck(job) ? needsYou(reason) : toReview(reason)
      }
      return {
        ...toReview(
          reasonOr({
            kind: phase.kind === 'stopped' ? 'stopped' : 'handedIn'
          }) ?? { kind: 'stopped' }
        ),
        ...stop
      }
    case 'finished':
      return { ...finished(phase.how), ...stop }
  }
}

const stageOf = (job: Job, placed: Placed, recipe: Recipe): JobStage | null => {
  if (placed.column !== 'implementing' && placed.group !== 'needsYou') return null
  switch (placed.reason?.kind) {
    case 'planReady':
      return 'plan'
    case 'checking':
    case 'checkWaits':
    case 'checkAsks':
    case 'checkFailed':
    case 'checkBroken':
    case 'checkOnlyThere':
    case 'inputsChanged':
      return 'check'
    case 'filesKeepChanging':
      return recipe.stages.find((stage) => stage === 'check' || stage === 'review') ?? 'build'
    case 'reviewing':
    case 'reviewWaits':
    case 'reviewChanges':
    case 'reviewFailed':
    case 'noReviewer':
      return 'review'
    case 'lookingAtChanges':
      return recipe.stages.find((stage) => stage === 'check' || stage === 'review') ?? 'build'
    default:
      if (job.phase.kind !== 'running') return null
      if (job.tries.checkFixes + job.tries.reviewFixes > 0) return 'fix'
      return hasStage(recipe, 'plan') && job.plan === null && job.note?.stage !== 'build' ? 'plan' : 'build'
  }
}

const isMissed = (job: Pick<Job, 'startAt' | 'isDue'>, now: number) =>
  job.startAt !== null && !job.isDue && now - job.startAt > MISSED_AFTER_MS

export type Blocker = { job: Job; view: JobView }

const isGoing = (view: JobView) => view.group !== 'finished' && view.column !== 'pending'

// On the landing branch it is where the next wave starts from. One that conflicts with it waits for the user alone.
const isOutOfTheWay = ({ landing, landed }: Job, isPicked: boolean) =>
  landed !== null || (!isPicked && landing?.by === 'rule' && landing.problem?.kind === 'conflict')

// The jobs that have to be finished first: the ones picked by hand, and every earlier wave of the project. A job that
// went back to Pending left its wave, but one picked by hand still counts.
export const blockersOf = (job: Job, jobs: ReadonlyArray<Job>, views: ReadonlyMap<string, JobView>): Array<Blocker> =>
  jobs.flatMap((other) => {
    if (other.id === job.id || job.without.includes(other.id)) return []
    const view = views.get(other.id)
    if (!view || view.group === 'finished') return []
    const isPicked = job.after.includes(other.id)
    if (isOutOfTheWay(other, isPicked)) return []
    const { wave } = job
    const isEarlier =
      wave !== null && other.wave !== null && other.wave < wave && other.projectId === job.projectId && isGoing(view)
    return isPicked || isEarlier ? [{ job: other, view }] : []
  })

export const stuckWhy = (view: JobView): StuckWhy | null => {
  if (view.column === 'pending') return 'pending'
  if (view.group === 'needsYou') return 'needsYou'
  if (view.group === 'paused' && view.reason?.kind !== 'interrupted') return 'paused'
  return view.group === 'toReview' && view.reason?.kind === 'stopped' ? 'stopped' : null
}

const blockedReason = (job: Job, blockers: ReadonlyArray<Blocker>): JobReason => {
  const count = blockers.length
  const title = blockers[0]?.job.title ?? ''
  const stuck = blockers.flatMap(({ job: other, view }) => {
    const why = stuckWhy(view)
    return why === null ? [] : [{ title: other.title, why }]
  })
  const [first] = stuck
  if (first) return { kind: 'heldBack', ...first, count: stuck.length }
  const waves = new Set(blockers.map((blocker) => (job.after.includes(blocker.job.id) ? null : blocker.job.wave)))
  const wave = waves.size === 1 ? ([...waves][0] ?? null) : null
  const isAllToReview = blockers.every(({ view }) => view.group === 'toReview')
  return { kind: isAllToReview ? 'review' : 'blocked', count, wave, title }
}

// Two jobs with the same key would change the same files at the same time. One that only reads is in nobody's way.
const folderKey = (job: Job, world: Pick<JobsWorld, 'threads' | 'sharedProjects' | 'readsOnly'>) => {
  if (world.readsOnly(job) && (job.move === null || !world.sharedProjects.has(job.projectId ?? ''))) return null
  const thread = job.threadId === null ? undefined : indexOf(world.threads).byId.get(job.threadId)
  if (thread) return thread.worktree ? thread.worktree.path : (thread.cwd ?? thread.projectId)
  return job.projectId !== null && world.sharedProjects.has(job.projectId) ? job.projectId : null
}

// An account that stopped at its usage limit gets no new agent until the reset, or for a while when that is not known.
// Then one turn tries it out, and the rest follow once that one got through.
type AccountHold = { at: number } | { isFree: boolean }

export const accountOfThread = ({ choice, agent }: Thread) => choice?.instanceId ?? `${agent}:default`

const accountHolds = (world: JobsWorld): ReadonlyMap<string, AccountHold> => {
  const hits = new Map<string, { hitAt: number; resetsAt: number | null }>()
  for (const thread of world.threads) {
    const account = accountOfThread(thread)
    if (thread.limit && thread.limit.hitAt > (hits.get(account)?.hitAt ?? 0)) hits.set(account, thread.limit)
  }
  const holds = new Map<string, AccountHold>()
  for (const [account, { hitAt, resetsAt }] of hits) {
    const until = resetsAt !== null && resetsAt > hitAt ? resetsAt : hitAt + LIMIT_RETRY_MS
    const users = world.threads.filter((thread) => accountOfThread(thread) === account)
    const gotThrough = users.some(
      ({ lastTurnStatus, lastTurnEndedAt, lastTurnDurationMs, turnStartedAt }) =>
        // A turn that began before the hit and still ended well says nothing about a new one.
        (lastTurnStatus === 'done' && (lastTurnEndedAt ?? 0) - (lastTurnDurationMs ?? 0) > hitAt) ||
        (turnStartedAt !== null && turnStartedAt > hitAt && world.now - turnStartedAt >= LIMIT_PROBE_MS)
    )
    if (gotThrough) continue
    if (until > world.now) {
      holds.set(account, { at: until })
      continue
    }
    const isTried =
      users.some((thread) => thread.turnStartedAt !== null && thread.turnStartedAt > hitAt) ||
      world.jobs.some((job) => world.launching.has(job.id) && world.accountOf(job) === account)
    holds.set(account, { isFree: !isTried })
  }
  return holds
}

type Capacity = {
  total: number
  byProject: Map<string, number>
  folders: Map<string, string>
  holds: Map<string, AccountHold>
}

// A job that asks something gives its slot away, so the others go on through the night, but it keeps its folder.
const capacityOf = (
  world: JobsWorld,
  views: ReadonlyMap<string, JobView>,
  { exceptId, holds = accountHolds(world) }: { exceptId?: string; holds?: ReadonlyMap<string, AccountHold> } = {}
): Capacity => {
  const capacity: Capacity = {
    total: 0,
    byProject: new Map(),
    folders: new Map(),
    holds: new Map(holds)
  }
  for (const job of world.jobs) {
    const view = views.get(job.id)
    if (job.id !== exceptId && (view?.holdsSlot || view?.isOpen)) takeRoom(capacity, job, world, view.holdsSlot)
  }
  return capacity
}

const takeRoom = (capacity: Capacity, job: Job, world: JobsWorld, takesSlot: boolean) => {
  if (takesSlot) {
    capacity.total += 1
    if (job.projectId !== null) capacity.byProject.set(job.projectId, (capacity.byProject.get(job.projectId) ?? 0) + 1)
  }
  const key = folderKey(job, world)
  if (key !== null) capacity.folders.set(key, job.id)
}

const takeAccount = (capacity: Capacity, job: Job, world: JobsWorld) => {
  const account = world.accountOf(job)
  if (account !== null && capacity.holds.has(account)) capacity.holds.set(account, { isFree: false })
}

const accountReason = (job: Job, world: JobsWorld, { holds }: Capacity): JobReason | null => {
  const account = world.accountOf(job)
  const hold = account === null ? undefined : holds.get(account)
  if (hold && !('isFree' in hold && hold.isFree)) return { kind: 'accountLimit', at: 'at' in hold ? hold.at : null }
  const high = world.highUsageOf(job)
  return high && { kind: 'usageHigh', ...high }
}

// Where there is no Git, a job that starts to write needs the folder for itself.
const folderTaken = (job: Job, world: JobsWorld, views: ReadonlyMap<string, JobView>): JobReason | null => {
  const key = folderKey(job, world)
  const holder = world.jobs.find((other) => {
    const view = views.get(other.id)
    if (key === null || other.id === job.id || !view) return false
    return (view.holdsSlot || view.isOpen) && folderKey(other, world) === key
  })
  return holder ? { kind: 'folderBusy', title: holder.title } : null
}

const roomFor = (job: Job, world: JobsWorld, capacity: Capacity): JobReason | null => {
  const key = folderKey(job, world)
  const holder = key === null ? undefined : capacity.folders.get(key)
  if (holder !== undefined && holder !== job.id)
    return {
      kind: 'folderBusy',
      title: world.jobs.find((other) => other.id === holder)?.title ?? ''
    }
  const { total, perProject } = world.limits
  if (capacity.total >= total) return { kind: 'full', limit: total, scope: 'all' }
  const inProject = job.projectId === null ? 0 : (capacity.byProject.get(job.projectId) ?? 0)
  if (inProject >= perProject) return { kind: 'full', limit: perProject, scope: 'project' }
  return accountReason(job, world, capacity)
}

const byTurn = (a: Job, b: Job) =>
  (a.wave ?? 0) - (b.wave ?? 0) || a.order - b.order || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)

export type Board = {
  views: ReadonlyMap<string, JobView>
  // Jobs that start now, in order; what is held back only by a pause or a full board is not in it.
  ready: ReadonlyArray<string>
  // Where each handed-in job stands on its way to the user.
  gates: ReadonlyMap<string, Gate>
  // Jobs whose check starts now, and the ones that get a reviewer now.
  checks: ReadonlyArray<string>
  reviews: ReadonlyMap<string, ModelChoice>
}

const isInterrupted = (job: Job, view: JobView | undefined) =>
  view?.group === 'paused' && view.reason?.kind === 'interrupted' && job.interruptions <= 1

type Halls = Pick<Board, 'checks' | 'reviews'> & {
  holds: Map<string, AccountHold>
}

// Checks are heavy, so only a few run beside each other, and a reviewer needs an account that is not at its limit.
const admit = (world: JobsWorld, views: Map<string, JobView>, gates: ReadonlyMap<string, Gate>): Halls => {
  const holds = new Map(accountHolds(world))
  const checks: Array<string> = []
  const reviews = new Map<string, ModelChoice>()
  let running = world.checking.size
  const say = (job: Job, reason: JobReason, patch: Partial<JobView> = {}) => {
    const view = views.get(job.id)
    if (view) views.set(job.id, { ...view, reason, ...patch })
  }
  for (const job of world.jobs.toSorted(byTurn)) {
    const gate = gates.get(job.id)?.kind
    if (gate === 'check' && !world.checking.has(job.id)) {
      if (running >= world.checksAtOnce) say(job, { kind: 'checkWaits', limit: world.checksAtOnce })
      else {
        running += 1
        checks.push(job.id)
      }
    }
    if (gate !== 'review') continue
    const all = world.reviewersOf(job)
    // One that just failed gets no second try while there is another.
    const others = all.filter(
      ({ instanceId }) => job.review?.verdict !== 'none' || instanceId !== job.review.instanceId
    )
    const candidates = others.length > 0 ? others : all
    if (candidates.length === 0) {
      say(job, world.noReviewerFor(job), {
        column: 'waiting',
        group: 'needsYou',
        isOpen: false,
        holdsSlot: false
      })
      continue
    }
    const free = candidates.find((choice) => {
      const hold = holds.get(choice.instanceId)
      return hold ? 'isFree' in hold && hold.isFree : world.highUsageFor(choice) === null
    })
    if (free) {
      reviews.set(job.id, free)
      if (holds.has(free.instanceId)) holds.set(free.instanceId, { isFree: false })
      continue
    }
    const times = candidates.flatMap((choice) => {
      const hold = holds.get(choice.instanceId) ?? world.highUsageFor(choice)
      return hold && 'at' in hold ? [hold.at] : []
    })
    say(
      job,
      {
        kind: 'reviewWaits',
        at: times.length === 0 ? null : Math.min(...times)
      },
      { holdsSlot: false }
    )
  }
  return { checks, reviews, holds }
}

export const boardOf = (world: JobsWorld): Board => {
  const views = new Map<string, JobView>()
  const gates = new Map<string, Gate>()
  for (const job of world.jobs) {
    const state = treeState(job, world)
    const { gate, ...placed } = place(job, world, state)
    if (gate) gates.set(job.id, gate)
    views.set(job.id, {
      id: job.id,
      isOpen: false,
      holdsSlot: false,
      ...placed,
      stage: stageOf(job, placed, world.recipeOf(job)),
      subThreads: state.subThreads,
      worksBeside: state.request !== null && state.worksBeside
    })
  }
  const { checks, reviews, holds } = admit(world, views, gates)
  const capacity = capacityOf(world, views, { holds })
  const ready: Array<string> = []
  const take = (job: Job) => {
    ready.push(job.id)
    takeRoom(capacity, job, world, true)
    takeAccount(capacity, job, world)
  }
  // What a quit cut off goes first: it already has a branch and half the work.
  for (const job of world.jobs.toSorted(byTurn)) {
    if (isInterrupted(job, views.get(job.id)) && !world.isPaused && roomFor(job, world, capacity) === null) take(job)
  }
  // A round of fixes is a new start for the account, so it waits too, and so does a fresh session in a worktree.
  for (const job of world.jobs) {
    const view = views.get(job.id)
    const isMoving = view?.reason?.kind === 'moving'
    if (!view || (gates.get(job.id)?.kind !== 'sendBack' && !isMoving)) continue
    const reason = accountReason(job, world, capacity) ?? (isMoving ? folderTaken(job, world, views) : null)
    if (reason === null) continue
    views.set(job.id, { ...view, column: 'waiting', group: 'planned', isOpen: false, holdsSlot: false, reason })
    gates.delete(job.id)
  }
  for (const job of world.jobs.toSorted(byTurn)) {
    const view = views.get(job.id)
    if (view?.reason?.kind !== 'accountLimit' || job.handIn !== null) continue
    const reason = accountReason(job, world, capacity) ?? roomFor(job, world, capacity)
    if (reason === null) take(job)
    views.set(job.id, { ...view, reason: reason ?? { kind: 'next' } })
  }
  // Blockers are judged by the views above, so one start never unblocks another in the same pass.
  const queued = world.jobs.filter((job) => job.phase.kind === 'queued' && views.get(job.id)?.reason === null)
  const settled = new Map(views)
  for (const job of queued.toSorted(byTurn)) {
    const reason = queuedReason(job, world, settled, capacity)
    if (reason.kind === 'next') take(job)
    const view = views.get(job.id)
    if (view) views.set(job.id, { ...view, reason, group: queuedGroup(job, reason) })
  }
  return { views, ready, gates, checks, reviews }
}

const queuedGroup = (job: Job, reason: JobReason): JobGroup => {
  switch (reason.kind) {
    case 'noProject':
    case 'startFailed':
    case 'missed':
      return 'needsYou'
    default:
      return job.wave === null || (job.startAt !== null && !job.isDue) ? 'planned' : 'wave'
  }
}

const queuedReason = (
  job: Job,
  world: JobsWorld,
  views: ReadonlyMap<string, JobView>,
  capacity: Capacity
): JobReason => {
  if (job.projectId === null) return { kind: 'noProject' }
  if (job.startError !== null) return { kind: 'startFailed', text: job.startError }
  if (job.startAt !== null && !job.isDue) {
    if (isMissed(job, world.now)) return { kind: 'missed', at: job.startAt }
    if (job.startAt > world.now) return { kind: 'planned', at: job.startAt }
  }
  const blockers = blockersOf(job, world.jobs, views)
  if (blockers.length > 0) return blockedReason(job, blockers)
  if (world.isPaused) return { kind: 'factoryPaused' }
  return roomFor(job, world, capacity) ?? { kind: 'next' }
}

export type JobStep =
  // Its agent works although nothing here asked for it: somebody wrote in the thread.
  | { type: 'adopt'; jobId: string; at: number }
  | { type: 'due'; jobId: string }
  | { type: 'start'; jobId: string }
  | { type: 'goOn'; jobId: string }
  | { type: 'askHandIn'; jobId: string }
  | { type: 'move'; jobId: string }
  | { type: 'overLimit'; jobId: string; what: LimitKind }
  | { type: 'handedIn'; jobId: string }
  | { type: 'look'; jobId: string }
  | { type: 'check'; jobId: string }
  | { type: 'review'; jobId: string; choice: ModelChoice }
  | { type: 'dropReviewer'; jobId: string }
  | {
      type: 'sendBack'
      jobId: string
      why: Extract<Gate, { kind: 'sendBack' }>['why']
    }

const gateStep = (job: Job, world: JobsWorld, board: Board): JobStep | null => {
  const gate = board.gates.get(job.id)
  const choice = board.reviews.get(job.id)
  switch (gate?.kind) {
    case 'passed':
      return { type: 'handedIn', jobId: job.id }
    case 'look':
      return world.looking.has(job.id) ? null : { type: 'look', jobId: job.id }
    case 'check':
      return board.checks.includes(job.id) ? { type: 'check', jobId: job.id } : null
    case 'review':
      return choice ? { type: 'review', jobId: job.id, choice } : null
    case 'dropReviewer':
      return { type: 'dropReviewer', jobId: job.id }
    case 'sendBack':
      return { type: 'sendBack', jobId: job.id, why: gate.why }
    default:
      return null
  }
}

// Its agent works, or is about to be told to. Neither a check, a review nor an open question is held against it.
const isAgentsTurn = (view: JobView, state: TreeState, gate: Gate | undefined) =>
  (state.isOpen && (state.request === null || state.worksBeside)) ||
  gate?.kind === 'sendBack' ||
  (!state.isOpen && !state.isSettling && (view.reason?.kind === 'handingIn' || view.reason?.kind === 'moving'))

export type NextSteps = { steps: Array<JobStep>; wakeAt: number | null }

export const nextSteps = (world: JobsWorld, board: Board = boardOf(world)): NextSteps => {
  const steps: Array<JobStep> = []
  const times: Array<number> = []
  const ready = new Set(board.ready)
  for (const job of world.jobs) {
    const view = board.views.get(job.id)
    if (!view || world.launching.has(job.id)) continue
    const { phase } = job
    const state = treeState(job, world)
    if (state.asksAt !== null) times.push(state.asksAt)
    if (state.isSettling) times.push(state.settledAt)
    if (view.reason?.kind === 'stopping') times.push(phase.at + STOP_GRACE_MS)
    if (view.reason?.kind === 'accountLimit' && view.reason.at !== null) times.push(view.reason.at)
    if (view.reason?.kind === 'usageHigh') times.push(view.reason.at)
    if (view.reason?.kind === 'reviewWaits' && view.reason.at !== null) times.push(view.reason.at)
    if (board.gates.get(job.id)?.kind === 'reviewing' && job.review) times.push(job.review.at + REVIEW_LIMIT_MS + 1)
    if (phase.kind !== 'running' && state.isOpen && view.reason?.kind !== 'stopping') {
      steps.push({
        type: 'adopt',
        jobId: job.id,
        at: state.turnAt > 0 ? state.turnAt : world.now
      })
      continue
    }
    // Written to after its hand-in while it never left the running side.
    if (phase.kind === 'running' && state.thread && job.handIn && !hasHandedIn(job, state.thread)) {
      steps.push({
        type: 'adopt',
        jobId: job.id,
        at: Math.max(phase.at, lastPromptAt(state.thread))
      })
      continue
    }
    const over =
      phase.kind === 'running' && isAgentsTurn(view, state, board.gates.get(job.id)) ? world.overLimitOf(job) : null
    if (over !== null) {
      steps.push({ type: 'overLimit', jobId: job.id, what: over })
      continue
    }
    if (phase.kind === 'running' && !state.isOpen && !state.isSettling && state.resumesAt === null) {
      const next = gateStep(job, world, board)
      if (next) steps.push(next)
      else if (view.reason?.kind === 'moving') steps.push({ type: 'move', jobId: job.id })
      else if (view.reason?.kind === 'handingIn' && job.handInAskedAt === null)
        steps.push({ type: 'askHandIn', jobId: job.id })
    }
    if (phase.kind === 'queued' && job.startAt !== null && !job.isDue) {
      if (job.startAt > world.now) times.push(job.startAt)
      else if (!isMissed(job, world.now)) steps.push({ type: 'due', jobId: job.id })
    }
    if (ready.has(job.id))
      steps.push({
        type: phase.kind === 'queued' ? 'start' : 'goOn',
        jobId: job.id
      })
  }
  return { steps, wakeAt: times.length === 0 ? null : Math.min(...times) }
}

export type StartWarning =
  | { kind: 'asker'; name: string; access: Access; isLimited: boolean }
  | { kind: 'textBy'; name: string }
  | Extract<
      JobReason,
      {
        kind: 'blocked' | 'review' | 'heldBack' | 'full' | 'folderBusy' | 'noProject' | 'accountLimit' | 'usageHigh'
      }
    >

// What speaks against starting it by hand right now. A paused factory does not: it only starts nothing by itself.
export const startWarnings = (job: Job, world: JobsWorld, board: Board = boardOf(world)): Array<StartWarning> => {
  if (job.projectId === null) return [{ kind: 'noProject' }]
  const warnings: Array<StartWarning | JobReason> = []
  const request = job.threadId === null ? outsiderOf(job) : null
  if (request)
    warnings.push({ kind: 'asker', name: askerName(request), access: request.access, isLimited: needsYesToCheck(job) })
  else if (job.threadId === null && job.textBy !== null) warnings.push({ kind: 'textBy', name: job.textBy })
  if (job.phase.kind === 'queued' || job.phase.kind === 'pending') {
    const blockers = blockersOf(job, world.jobs, board.views)
    if (blockers.length > 0) warnings.push(blockedReason(job, blockers))
  }
  const room = roomFor(job, world, capacityOf(world, board.views, { exceptId: job.id }))
  // Trying again is what the user asks for on the job that hit the limit itself.
  const isAboutAccount = room?.kind === 'accountLimit' || room?.kind === 'usageHigh'
  if (room && !(isAboutAccount && job.phase.kind === 'running')) warnings.push(room)
  return warnings as Array<StartWarning>
}

export const canStartAnyway = (warnings: ReadonlyArray<StartWarning>) =>
  warnings.every(({ kind }) => kind !== 'folderBusy' && kind !== 'noProject')

type Linked = Pick<Job, 'id' | 'after' | 'wave' | 'projectId'>

// Whether the job would, through the ones it waits for and the waves before its own, wait for itself.
export const wouldLoop = (jobs: ReadonlyArray<Linked>, changed: Linked) => {
  const all = new Map(jobs.map((job) => [job.id, job]))
  all.set(changed.id, changed)
  const needsOf = (job: Linked) => [
    ...job.after,
    ...[...all.values()].flatMap((other) =>
      job.wave !== null && other.wave !== null && other.wave < job.wave && other.projectId === job.projectId
        ? [other.id]
        : []
    )
  ]
  const next = needsOf(changed)
  const seen = new Set<string>()
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (id === changed.id) return true
    if (seen.has(id)) continue
    seen.add(id)
    const job = all.get(id)
    if (job) next.push(...needsOf(job))
  }
  return false
}

// The first wave that still holds the next one back. A job that joins it waits for nobody's merge.
export const openWave = (projectId: string | null, jobs: ReadonlyArray<Job>, views: ReadonlyMap<string, JobView>) => {
  const open = jobs.flatMap((job) => {
    const view = views.get(job.id)
    if (job.projectId !== projectId || job.wave === null || view === undefined) return []
    return isGoing(view) && !isOutOfTheWay(job, false) ? [job.wave] : []
  })
  return open.length > 0 ? Math.min(...open) : 1
}

export const runningCount = (views: ReadonlyMap<string, JobView>) =>
  [...views.values()].filter((view) => view.holdsSlot).length

export type FactoryState =
  | { kind: 'paused' }
  | { kind: 'empty' }
  | { kind: 'full'; limit: number }
  | { kind: 'starting'; title: string }
  | { kind: 'planned'; title: string; at: number }
  | { kind: 'held'; title: string; reason: JobReason }

export const factoryState = (world: JobsWorld, board: Board): FactoryState => {
  if (world.isPaused) return { kind: 'paused' }
  const waiting = world.jobs
    .filter((job) => {
      const view = board.views.get(job.id)
      const kind = view?.reason?.kind
      const isHeldByAccount = kind === 'accountLimit' || kind === 'usageHigh'
      return view?.column === 'waiting' && (job.phase.kind === 'queued' || isHeldByAccount)
    })
    .toSorted(byTurn)
  const [starting] = board.ready
  if (starting !== undefined)
    return {
      kind: 'starting',
      title: world.jobs.find((job) => job.id === starting)?.title ?? ''
    }
  const reasons = waiting.flatMap((job) => {
    const reason = board.views.get(job.id)?.reason
    return reason ? [{ title: job.title, reason }] : []
  })
  const full = reasons.find(({ reason }) => reason.kind === 'full' && reason.scope === 'all')
  if (full) return { kind: 'full', limit: world.limits.total }
  const held = reasons.find(({ reason }) => reason.kind !== 'planned')
  if (held) return { kind: 'held', ...held }
  const planned = reasons
    .flatMap(({ title, reason }) => (reason.kind === 'planned' ? [{ title, at: reason.at }] : []))
    .toSorted((a, b) => a.at - b.at)[0]
  return planned ? { kind: 'planned', ...planned } : { kind: 'empty' }
}
