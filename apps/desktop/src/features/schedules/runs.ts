import { plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useEnvironments } from '@/features/environments/store'
import { isConnected } from '@/features/environments/utils'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { turnEndEvent } from '@/features/notifications/rules'
import { notify } from '@/features/notifications/utils'
import { stopThreadTree } from '@/features/orchestration/utils'
import { useSettings } from '@/features/settings/store'
import { isThreadShown } from '@/features/splits/utils'
import { useApprovals, useQuestions } from '@/features/threads/store'
import {
  answerApproval,
  answerQuestion,
  choiceProvider,
  closeSession,
  openThreadById,
  submitPrompt
} from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { ScheduleLink, Thread, ThreadWorktree } from '@/features/workspace/types'
import { worktreeTarget } from '@/features/worktrees/targets'
import { cleanUpWorktree } from '@/features/worktrees/utils'
import { ipc } from '@/lib/ipc'
import type { AfterRun, AutomationEvent, Environment, ScheduleEntry, ScheduleFire } from '@/lib/ipc'
import { drafts } from './active'
import {
  APPROVAL_TIMEOUT_MS,
  MAX_CHECK_SECS,
  MAX_QUEUED_EVENTS,
  PULSE_MS,
  RUNS_PER_HOUR,
  SETTLE_DELAY_MS,
  SYNC_DELAY_MS
} from './constants'
import {
  decideStart,
  hourlyLimitEnds,
  isCompleted,
  isEventKind,
  matchesOutcome,
  nextTryAt,
  settledState,
  startedLastHour,
  treeOf
} from './engine'
import type { RunEnd } from './engine'
import { eventLabel } from './labels'
import { runFacts } from './run-facts'
import { useSchedules } from './store'
import type { RunTrigger, Schedule, ScheduleDraft, ScheduleRun } from './types'

// Rust says when a time is due and which events arrived; this side decides whether a run starts, waits or is skipped,
// and runs it as a normal thread.

const store = () => useSchedules.getState()

export const findSchedule = (id: string) => store().schedules.find((schedule) => schedule.id === id)

const findRun = (scheduleId: string, runId: string) => findSchedule(scheduleId)?.history.find((run) => run.id === runId)

const threadsNow = () => useWorkspace.getState().threads

const findThread = (id: string | null) => (id === null ? undefined : threadsNow().find((thread) => thread.id === id))

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export type RunRequest = {
  dueAt: number
  late: boolean
  trigger: RunTrigger
  eventId: string | null
  after: AfterRun | null
}

export const requestBy = (kind: RunTrigger['kind'], dueAt = Date.now()): RunRequest => ({
  dueAt,
  late: false,
  trigger: { kind, triggerId: null, detail: null, url: null },
  eventId: null,
  after: null
})

const settingsOf = (schedule: Schedule, runId: string): Schedule => ({
  ...schedule,
  ...drafts.get(runId),
  triggers: schedule.triggers
})

const newRun = (request: RunRequest, patch: Partial<ScheduleRun>): ScheduleRun => ({
  id: newId(),
  threadId: null,
  dueAt: request.dueAt,
  startedAt: Date.now(),
  endedAt: null,
  status: 'running',
  late: request.late,
  reason: null,
  environmentId: null,
  trigger: request.trigger,
  eventId: request.eventId,
  after: request.after,
  failedTries: [],
  retryAt: null,
  result: null,
  tokens: null,
  costUsd: null,
  files: null,
  branch: null,
  pullRequest: null,
  ...patch
})

const isPending = (run: ScheduleRun) => run.status === 'running' || (run.status === 'queued' && run.retryAt !== null)

const isWaitingTurn = (run: ScheduleRun) => run.status === 'queued' && run.retryAt === null

const isByHand = (kind: RunTrigger['kind']) => kind === 'manual' || kind === 'test' || kind === 'again'

export const isRunGoing = (schedule: Schedule) => schedule.history.some(isPending)

const waitingCounts = (schedule: Schedule) => {
  const waiting = schedule.history.filter(isWaitingTurn)
  const events = waiting.filter((run) => isEventKind(run.trigger.kind)).length
  return { times: waiting.length - events, events }
}

// A run that was skipped or never got its turn costs nothing, so only started ones count.
const recentStarts = () =>
  store()
    .schedules.flatMap((schedule) => schedule.history)
    .filter((run) => run.status !== 'skipped' && run.status !== 'queued')
    .map((run) => run.startedAt)

export const hourlyLimitUntil = () => hourlyLimitEnds(recentStarts(), Date.now())

const skip = (scheduleId: string, request: RunRequest, reason: string) =>
  store().addRun(scheduleId, newRun(request, { status: 'skipped', endedAt: Date.now(), reason }))

// Resolves to the run, or null when it was dropped; a dropped one is in History with the reason.
export const requestRun = (scheduleId: string, request: RunRequest, draft?: ScheduleDraft) => {
  const schedule = findSchedule(scheduleId)
  if (!schedule) return null
  const { overlap, workspace } = draft ?? schedule
  const byHand = isByHand(request.trigger.kind)
  const decision = decideStart({
    overlap: byHand && overlap === 'wait' ? 'skip' : overlap,
    isGoing: isRunGoing(schedule),
    isEvent: isEventKind(request.trigger.kind),
    hasOwnWorktree: workspace === 'worktree',
    waiting: waitingCounts(schedule),
    startedLastHour: startedLastHour(recentStarts(), Date.now())
  })
  if (decision.type === 'drop') {
    const reason =
      decision.why === 'running'
        ? t`still running`
        : plural(MAX_QUEUED_EVENTS, { one: '# run was already waiting', other: '# runs were already waiting' })
    if (byHand) toast.error(t`The previous run is still going`)
    else skip(scheduleId, request, reason)
    return null
  }
  const isWaiting = decision.type === 'wait'
  const run = newRun(request, {
    status: isWaiting ? 'queued' : 'running',
    reason: !isWaiting
      ? null
      : decision.why === 'running'
        ? t`waits for the run before it`
        : t`waits: 60 runs started in the last hour`
  })
  if (draft) drafts.set(run.id, draft)
  store().addRun(scheduleId, run)
  if (!isWaiting) void launch(scheduleId, run.id)
  return run.id
}

export const runNow = (scheduleId: string) => requestRun(scheduleId, requestBy('manual'))

const THREAD_WAIT_MS = 60_000

// A run gets its thread once its check has passed and its worktree is made; null when it ended or waits before that.
export const threadOfRun = (scheduleId: string, runId: string | null) =>
  new Promise<string | null>((resolve) => {
    if (runId === null) {
      resolve(null)
      return
    }
    const read = () => {
      const run = findRun(scheduleId, runId)
      if (run?.status === 'running' && run.threadId === null) return
      clearTimeout(timer)
      stop()
      resolve(run?.threadId ?? null)
    }
    const stop = useSchedules.subscribe(read)
    const timer = setTimeout(() => {
      stop()
      resolve(null)
    }, THREAD_WAIT_MS)
    read()
  })

export const runAgain = (scheduleId: string, runId: string) => {
  const run = findRun(scheduleId, runId)
  if (!run) return null
  const trigger: RunTrigger = { ...run.trigger, kind: 'again' }
  return requestRun(scheduleId, { ...requestBy('again'), trigger, eventId: run.eventId, after: run.after })
}

// A one-time automation is off as soon as it fires, and what the owner starts by hand runs on a paused one too.
const isTurnedOff = (schedule: Schedule, run: ScheduleRun) =>
  !schedule.enabled && !isCompleted(schedule.triggers) && !isByHand(run.trigger.kind)

// The oldest waiting run of each automation starts once nothing holds it.
const pump = () => {
  const now = Date.now()
  for (const { id, history } of store().schedules) {
    for (const run of [...history].reverse()) {
      if (run.status !== 'queued') continue
      const schedule = findSchedule(id)
      if (!schedule) break
      if (isTurnedOff(schedule, run)) {
        const reason = t`the automation was paused`
        store().updateRun(id, run.id, { status: 'skipped', endedAt: now, retryAt: null, reason })
        continue
      }
      if (store().isAllPaused) continue
      if (startedLastHour(recentStarts(), now) >= RUNS_PER_HOUR) return
      const { overlap, workspace } = settingsOf(schedule, run.id)
      const isParallel = overlap === 'parallel' && workspace === 'worktree'
      const isRetry = run.retryAt !== null
      if (isRetry ? (run.retryAt ?? 0) > now : !isParallel && isRunGoing(schedule)) continue
      store().updateRun(id, run.id, {
        status: 'running',
        retryAt: null,
        reason: null,
        ...(isRetry ? {} : { startedAt: now })
      })
      void launch(id, run.id)
    }
  }
}

// Places

export const runEnvironment = (schedule: Pick<Schedule, 'runsOn'>, environments: ReadonlyArray<Environment>) =>
  schedule.runsOn === null ? null : (environments.find((environment) => environment.id === schedule.runsOn) ?? null)

export const isEnvironmentMissing = (schedule: Pick<Schedule, 'runsOn'>, environments: ReadonlyArray<Environment>) =>
  schedule.runsOn !== null && runEnvironment(schedule, environments) === null

const canRunOn = (environment: Environment) => environment.via === 'ssh' && isConnected(environment.status)

type ThreadPlace = { cwd: string | null; runsOn: string | null; worktree: ThreadWorktree | null }

// An automation's thread never belongs to a project: it works in a fixed folder, its own worktree, or a scratch folder.
export const newThreadRecord = (
  choice: ModelChoice,
  title: string,
  schedule: ScheduleLink,
  place: ThreadPlace
): Thread => {
  const now = Date.now()
  return {
    id: newId(),
    projectId: null,
    scratchPath: null,
    title,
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
    schedule,
    ...(place.worktree ? { worktree: place.worktree } : place.cwd === null ? {} : { cwd: place.cwd }),
    ...(place.runsOn === null ? {} : { runsOn: place.runsOn })
  }
}

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

const pad = (value: number) => String(value).padStart(2, '0')

// The short tail keeps two runs of one minute apart.
export const runBranch = (prefix: string, name: string, at: Date, tail: string) => {
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
  return `${prefix.trim()}auto/${slug(name) || 'run'}-${day}-${pad(at.getHours())}${pad(at.getMinutes())}-${tail}`
}

const makeWorktree = async (scheduleId: string, name: string, folder: string): Promise<ThreadWorktree> => {
  const { worktreeBranchPrefix, worktreeLocation, worktreeFromRemote, keepMainUpToDate } = useSettings.getState()
  const branches = await ipc.gitBranches(folder)
  const base = branches.current ?? branches.defaultBranch
  if (!base) throw new Error(t`The folder has no branch to start a worktree from`)
  const branch = runBranch(worktreeBranchPrefix, name, new Date(), newId().slice(0, 4))
  const project = useWorkspace.getState().projects.find((candidate) => candidate.path === folder)
  const made = await ipc.worktreeCreate(folder, project?.id ?? scheduleId, branch, base, {
    location: worktreeLocation,
    fromRemote: worktreeFromRemote,
    keepMainUpToDate
  })
  return { base, branch: made.branch, path: made.path, root: made.root }
}

// Rust keeps the branch when it removes a worktree. A run that committed nothing leaves nothing on it, so it goes too.
const cleanRunWorktree = async (threadId: string, folder: string | null) => {
  const thread = findThread(threadId)
  const worktree = thread?.worktree
  const target = worktree ? worktreeTarget(worktree) : null
  if (!worktree || !target || folder === null) return
  const isIdle = () => treeOf(threadsNow(), threadId).every((member) => member.turnStartedAt === null)
  try {
    const result = await cleanUpWorktree(folder, target, 'merged', isIdle)
    if (result?.kind !== 'removed') return
    useWorkspace.getState().changeThread(threadId, ({ worktree: _gone, ...rest }) => ({ ...rest, cwd: folder }))
    await ipc.worktreeRemove(folder, target, worktree.branch, worktree.base, false).catch(() => undefined)
  } catch (error) {
    console.error('Could not clean up the worktree of a run', error)
  }
}

// Starting

// The agent reads this, so it stays English in the system locale whatever language the app shows.
const runPrompt = (name: string, run: ScheduleRun, startedBy: string | null, text: string) => {
  const due = new Date(run.dueAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const isTimed = run.trigger.kind === 'schedule' || run.trigger.kind === 'once'
  const why = startedBy
    ? `started by ${startedBy}`
    : isTimed
      ? `scheduled run for ${due}${run.late ? ' (ran late)' : ''}`
      : `run started by the owner on ${due}`
  return `${name} · ${why}\n\n${text}`
}

export const instructionsError = (error: unknown) => {
  const detail = errorText(error)
  return t`Could not read the instructions: ${detail}`
}

// Something the owner has to fix first; trying again would only repeat it.
class SetupError extends Error {}

const providerProblem = (choice: ModelChoice) => {
  const { instances } = useProviders.getState()
  const instance = instances.find((entry) => entry.id === choice.instanceId)
  if (!instance && instances.length > 0)
    return t`Its provider instance was deleted; edit the automation to pick another`
  if (instance?.enabled === false) {
    const { displayName } = instance
    return t`${displayName} is turned off in Settings → Providers`
  }
  return null
}

const readInstructions = async (scheduleId: string, draft: ScheduleDraft | undefined) => {
  if (draft) return draft.instructions.trim()
  try {
    return (await ipc.scheduleFiles(scheduleId)).instructions.trim()
  } catch (error) {
    throw new SetupError(instructionsError(error))
  }
}

const checkReason = (outcome: 'failed' | 'timedOut', code: number | null) => {
  if (outcome === 'timedOut') return t`by its check, it took too long`
  const exit = code ?? '?'
  return t`by its check, exit code ${exit}`
}

const continuedThread = (schedule: Schedule, runId: string) => {
  const last = schedule.history.find((run) => run.id !== runId && run.threadId !== null && findThread(run.threadId))
  const thread = findThread(last?.threadId ?? null)
  return thread && thread.turnStartedAt === null ? thread : undefined
}

const launch = async (scheduleId: string, runId: string) => {
  const isStillWanted = () => findRun(scheduleId, runId)?.status === 'running'
  try {
    await prepare(scheduleId, runId, isStillWanted)
  } catch (error) {
    if (!isStillWanted()) return
    const reason = errorText(error)
    failBeforeStart(scheduleId, runId, reason)
    finish(scheduleId, runId, { status: 'failed', isFinal: error instanceof SetupError }, reason)
  }
}

const prepare = async (scheduleId: string, runId: string, isStillWanted: () => boolean) => {
  const saved = findSchedule(scheduleId)
  const run = findRun(scheduleId, runId)
  if (!saved || !run) return
  const schedule = settingsOf(saved, runId)
  const instructions = await readInstructions(scheduleId, drafts.get(runId))
  if (!instructions) throw new SetupError(t`The instructions are empty`)
  const problem = providerProblem(schedule.choice)
  if (problem) throw new SetupError(problem)
  const environment = runEnvironment(schedule, useEnvironments.getState().environments)
  if (environment && !canRunOn(environment)) {
    endSkipped(scheduleId, runId, t`Environment offline`, environment.id)
    return
  }
  let checkOutput: string | null = null
  if (schedule.check && !environment) {
    const folder = schedule.folder ?? (await ipc.scheduleDir(scheduleId))
    const seconds = Math.min(schedule.check.timeoutSecs, MAX_CHECK_SECS)
    const result = await ipc.automationCheck(folder, schedule.check.command, seconds)
    if (!isStillWanted()) return
    if (result.outcome !== 'passed') {
      endSkipped(scheduleId, runId, checkReason(result.outcome, result.code), null, result.output)
      return
    }
    checkOutput = result.output
  }
  const filled = await ipc.automationPrompt({
    instructions,
    eventId: run.eventId,
    after: run.after,
    checkOutput,
    lastResult: saved.history.find((other) => other.id !== runId && other.result !== null)?.result ?? null
  })
  const earlier = schedule.session === 'continue' ? continuedThread(saved, runId) : undefined
  const needsWorktree = !earlier && schedule.workspace === 'worktree' && schedule.folder !== null && !environment
  const worktree =
    needsWorktree && schedule.folder !== null ? await makeWorktree(scheduleId, schedule.name, schedule.folder) : null
  // The owner may have written in it since the last run; that session does not know it is a run's.
  if (earlier) await closeSession(earlier.id)
  if (!isStillWanted()) return
  const thread =
    earlier ??
    newThreadRecord(
      schedule.choice,
      schedule.name,
      { scheduleId, role: 'run' },
      { cwd: schedule.folder, runsOn: environment?.id ?? null, worktree }
    )
  if (!earlier) useWorkspace.getState().addThread(thread)
  else useWorkspace.getState().updateThread(thread.id, { lastTurnStatus: null, choice: schedule.choice })
  store().updateRun(scheduleId, runId, {
    threadId: thread.id,
    environmentId: environment?.id ?? null,
    branch: worktree?.branch ?? null
  })
  submitPrompt(thread.id, {
    text: runPrompt(schedule.name, run, filled.startedBy, filled.text),
    images: [],
    attachments: []
  })
}

// Ending

const endSkipped = (
  scheduleId: string,
  runId: string,
  reason: string,
  environmentId: string | null,
  output: string | null = null
) => {
  drafts.delete(runId)
  store().updateRun(scheduleId, runId, {
    status: 'skipped',
    endedAt: Date.now(),
    reason,
    environmentId,
    result: output === '' ? null : output
  })
  pump()
}

// The Inbox and the phone list threads, so a run that never got one still leaves a thread that says why.
const failBeforeStart = (scheduleId: string, runId: string, reason: string) => {
  const schedule = findSchedule(scheduleId)
  const run = findRun(scheduleId, runId)
  if (!schedule || !run || findThread(run.threadId)) return
  const now = Date.now()
  const thread: Thread = {
    ...newThreadRecord(
      schedule.choice,
      schedule.name,
      { scheduleId, role: 'run' },
      { cwd: schedule.folder, runsOn: null, worktree: null }
    ),
    items: [{ id: newId(), kind: 'notice', text: reason, tone: 'error' }],
    lastTurnStatus: 'failed',
    lastTurnEndedAt: now,
    unread: true
  }
  useWorkspace.getState().addThread(thread)
  store().updateRun(scheduleId, runId, { threadId: thread.id })
}

const isScheduleShown = (scheduleId: string) => store().viewingScheduleId === scheduleId

const tellOwner = (schedule: Schedule, run: ScheduleRun, end: RunEnd, reason: string | null) => {
  const isGood = end.status === 'done'
  if (end.status === 'stopped' || schedule.tell === 'never' || (isGood && schedule.tell === 'problems')) return
  const { threadId } = run
  if (threadId === null) return
  const body = isGood
    ? (run.result?.split('\n')[0] ?? t`Finished`)
    : end.status === 'timedOut'
      ? t`Timed out`
      : (reason ?? t`Failed`)
  const isTargetShown = isThreadShown(threadId)
  void notify({
    event: turnEndEvent(isGood ? 'done' : 'failed', false),
    title: schedule.name,
    body,
    target: { kind: 'thread', threadId },
    isTargetShown
  }).then((isFocused) => {
    if (!isFocused || !useSettings.getState().notifyToast || isTargetShown) return
    const show = isGood ? toast.success : toast.error
    show(schedule.name, { description: body, action: { label: t`Open`, onClick: () => openThreadById(threadId) } })
  })
}

type RunEndListener = (scheduleId: string, runId: string) => void

let onRunDone: RunEndListener | null = null

// Improving from a good run starts here; that code uses this file, so it cannot be imported.
export const onRunSucceeded = (listener: RunEndListener) => {
  onRunDone = listener
}

const finish = (scheduleId: string, runId: string, end: RunEnd, reason: string | null) => {
  const saved = findSchedule(scheduleId)
  const run = findRun(scheduleId, runId)
  if (!saved || !run || run.status !== 'running') return
  const schedule = settingsOf(saved, runId)
  const now = Date.now()
  const { threadId } = run
  spent.delete(runId)
  const facts = threadId === null ? null : runFacts(threadsNow(), threadId, run.startedAt)
  const retryAt = nextTryAt(end, run.failedTries.length + 1, schedule.retries, now)
  const isBad = end.status === 'failed' || end.status === 'timedOut'
  if (threadId !== null) {
    // A thread whose turn was stopped by the time limit would otherwise read as stopped by the user.
    useWorkspace.getState().updateThread(threadId, {
      ...(isBad && { lastTurnStatus: 'failed' as const }),
      unread: isBad && retryAt === null && !isThreadShown(threadId)
    })
    if ((!isBad || retryAt !== null) && useSettings.getState().settleScheduleRuns)
      useWorkspace.getState().updateThread(threadId, { settledAt: now, pinnedAt: null })
    // The next prompt opens it again, without the permissions that belong to a run.
    void closeSession(threadId)
    if (schedule.session === 'fresh' || retryAt !== null) void cleanRunWorktree(threadId, schedule.folder)
  }
  if (retryAt !== null) {
    store().updateRun(scheduleId, runId, {
      status: 'queued',
      retryAt,
      reason,
      failedTries: [...run.failedTries, { threadId, endedAt: now, reason }]
    })
    return
  }
  const spentBefore = run.failedTries.length > 0
  store().updateRun(scheduleId, runId, { status: end.status, endedAt: now, reason, ...facts })
  drafts.delete(runId)
  const ended = findRun(scheduleId, runId) ?? run
  if (!isScheduleShown(scheduleId)) store().update(scheduleId, { unread: true })
  tellOwner(schedule, ended, end, spentBefore ? (reason ?? t`Every try failed`) : reason)
  if (run.trigger.kind !== 'test') startFollowers(schedule, ended)
  if (end.status === 'done' && saved.suggestImprovements && run.trigger.kind !== 'test') onRunDone?.(scheduleId, runId)
  pump()
}

const OUTCOME_TEXT = {
  done: 'succeeded',
  failed: 'failed',
  timedOut: 'ran out of time',
  stopped: 'was stopped'
} as const

const startFollowers = (source: Schedule, run: ScheduleRun) => {
  if (run.status !== 'done' && run.status !== 'failed' && run.status !== 'timedOut' && run.status !== 'stopped') return
  const after: AfterRun = { name: source.name, outcome: OUTCOME_TEXT[run.status], result: run.result }
  const { schedules, isAllPaused } = store()
  if (isAllPaused) return
  for (const schedule of schedules) {
    const trigger = schedule.triggers.find(
      ({ when }) => when.type === 'after' && when.scheduleId === source.id && matchesOutcome(when.outcome, run.status)
    )
    if (!schedule.enabled || !trigger) continue
    requestRun(schedule.id, {
      ...requestBy('after'),
      trigger: { kind: 'after', triggerId: trigger.id, detail: source.name, url: null },
      after
    })
  }
}

type GoingRun = { schedule: Schedule; run: ScheduleRun }

const goingRuns = (): Array<GoingRun> =>
  store().schedules.flatMap((schedule) =>
    schedule.history.flatMap((run) => (run.status === 'running' ? [{ schedule, run }] : []))
  )

let going: Array<GoingRun> = []

const settling = new Map<string, ReturnType<typeof setTimeout>>()

// A result posted while its parent cannot be woken stays undelivered for good, so only a fresh one holds the run.
const MAIL_MS = 30_000

const hasMail = (threadId: string) => {
  const thread = findThread(threadId)
  if (!thread || thread.wakeOnResults === false || thread.lastTurnStatus !== 'done') return false
  const since = Date.now() - MAIL_MS
  return thread.items.some((item) => item.kind === 'threadResult' && !item.delivered && (item.at ?? 0) > since)
}

const lastError = (thread: Thread) => {
  const notice = thread.items.findLast((item) => item.kind === 'notice' && item.tone === 'error')
  return notice?.kind === 'notice' ? (notice.text.split('\n')[0] ?? null) : null
}

const settleNow = (scheduleId: string, runId: string) => {
  settling.delete(runId)
  const run = findRun(scheduleId, runId)
  if (run?.status !== 'running' || run.threadId === null) return
  const state = settledState(threadsNow(), run.threadId, hasMail)
  if (state.state !== 'settled') return
  const thread = findThread(run.threadId)
  const reason = state.status === 'failed' && thread ? lastError(thread) : null
  finish(scheduleId, runId, { status: state.status, isFinal: false }, reason)
}

const checkRuns = () => {
  for (const { schedule, run } of going) {
    if (run.threadId === null) continue
    const state = settledState(threadsNow(), run.threadId, hasMail)
    if (state.state === 'gone') {
      store().updateRun(schedule.id, run.id, {
        status: 'failed',
        endedAt: Date.now(),
        reason: t`its thread was deleted`
      })
      pump()
      continue
    }
    const timer = settling.get(run.id)
    if (state.state === 'going') {
      clearTimeout(timer)
      settling.delete(run.id)
    } else if (timer === undefined) {
      settling.set(
        run.id,
        setTimeout(() => settleNow(schedule.id, run.id), SETTLE_DELAY_MS)
      )
    }
  }
}

const stopRunTree = (threadId: string) => {
  for (const member of treeOf(threadsNow(), threadId)) {
    for (const approval of useApprovals.getState().byThread[member.id] ?? [])
      void answerApproval(member.id, approval.requestId, 'deny')
    for (const question of useQuestions.getState().byThread[member.id] ?? [])
      void answerQuestion(member.id, question.requestId, null)
  }
  stopThreadTree(threadId)
}

// The user's own stop. A run that waits for its turn or its next try just ends.
export const stopRun = (scheduleId: string, runId: string) => {
  const run = findRun(scheduleId, runId)
  if (!run) return
  if (run.status === 'queued') {
    drafts.delete(runId)
    store().updateRun(scheduleId, runId, { status: 'stopped', endedAt: Date.now(), retryAt: null, reason: null })
    pump()
    return
  }
  if (run.status !== 'running') return
  if (run.threadId !== null) stopRunTree(run.threadId)
  finish(scheduleId, runId, { status: 'stopped', isFinal: true }, null)
}

const isAsking = (threadId: string) =>
  (useApprovals.getState().byThread[threadId]?.length ?? 0) > 0 ||
  (useQuestions.getState().byThread[threadId]?.length ?? 0) > 0

export const isRunAsking = (threads: ReadonlyArray<Thread>, threadId: string) =>
  treeOf(threads, threadId).some((member) => isAsking(member.id))

const approvalTimers = new Map<string, ReturnType<typeof setTimeout>>()

const timeOutApproval = (scheduleId: string, runId: string) => {
  approvalTimers.delete(runId)
  const run = findRun(scheduleId, runId)
  if (run?.status !== 'running' || run.threadId === null) return
  stopRunTree(run.threadId)
  const minutes = APPROVAL_TIMEOUT_MS / 60_000
  const reason = plural(minutes, {
    one: 'no one answered an approval within # minute',
    other: 'no one answered an approval within # minutes'
  })
  finish(scheduleId, runId, { status: 'failed', isFinal: true }, reason)
}

// No one may be at the computer during a run, so with "refuse" a wait for an answer has a deadline.
const watchRequests = () => {
  const threads = threadsNow()
  const waiting = going.filter(
    ({ schedule, run }) =>
      settingsOf(schedule, run.id).ifAsked === 'refuse' && run.threadId !== null && isRunAsking(threads, run.threadId)
  )
  const ids = new Set(waiting.map(({ run }) => run.id))
  for (const [runId, timer] of approvalTimers) {
    if (ids.has(runId)) continue
    clearTimeout(timer)
    approvalTimers.delete(runId)
  }
  for (const { schedule, run } of waiting) {
    if (approvalTimers.has(run.id)) continue
    approvalTimers.set(
      run.id,
      setTimeout(() => timeOutApproval(schedule.id, run.id), APPROVAL_TIMEOUT_MS)
    )
  }
}

// Working time of each run, by run id. Time asleep, waiting for the owner or for a usage limit does not count.
const spent = new Map<string, number>()

let lastPulse = Date.now()

const checkTimeLimits = (now: number) => {
  const passed = Math.min(now - lastPulse, 2 * PULSE_MS)
  lastPulse = now
  for (const { schedule, run } of going) {
    const { threadId } = run
    const limit = settingsOf(schedule, run.id).timeLimitMinutes
    if (threadId === null || limit === null) continue
    const thread = findThread(threadId)
    if (thread?.limit?.resumeAt != null || isRunAsking(threadsNow(), threadId)) continue
    const total = (spent.get(run.id) ?? 0) + passed
    spent.set(run.id, total)
    if (total < limit * 60_000) continue
    stopRunTree(threadId)
    const reason = plural(limit, { one: 'ran longer than # minute', other: 'ran longer than # minutes' })
    finish(schedule.id, run.id, { status: 'timedOut', isFinal: false }, reason)
  }
}

const pulse = () => {
  checkTimeLimits(Date.now())
  checkRuns()
  pump()
  if (hasMoreEvents && listening) void takeEvents()
}

// What Rust hands over

const syncNow = async () => {
  const { schedules, isAllPaused } = store()
  const entries = schedules.map((schedule): ScheduleEntry => ({
    id: schedule.id,
    enabled: schedule.enabled && !isAllPaused,
    missed: schedule.missed,
    times: schedule.triggers.flatMap(({ id, when, anchorAt }) =>
      when.type === 'schedule' || when.type === 'once' ? [{ id, when, after: anchorAt }] : []
    )
  }))
  const problems = await ipc.schedulerSync(entries)
  for (const problem of problems) {
    if (!findSchedule(problem.ownerId)?.enabled) continue
    store().update(problem.ownerId, { enabled: false, problem: problem.message })
  }
  await ipc.automationSync(
    schedules
      .filter((schedule) => schedule.enabled && !isAllPaused)
      .map((schedule) => ({
        id: schedule.id,
        github: schedule.triggers.flatMap(({ id, when, anchorAt }) =>
          when.type === 'github' ? [{ id, event: when.event, repos: when.repos, filters: when.filters, anchorAt }] : []
        ),
        webCall: schedule.triggers.find(({ when }) => when.type === 'webCall')?.id ?? null
      }))
  )
}

let syncTimer: ReturnType<typeof setTimeout> | undefined
// Rust may fire what was missed while the app was closed as soon as it has the list, so it waits for the listeners.
let listening = false

const syncSoon = () => {
  if (!listening) return
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    syncNow().catch((error: unknown) => console.error('Could not sync the automations', error))
  }, SYNC_DELAY_MS)
}

const handleFire = (fire: ScheduleFire) => {
  const schedule = findSchedule(fire.ownerId)
  const trigger = schedule?.triggers.find((candidate) => candidate.id === fire.triggerId)
  if (!schedule || !trigger || !schedule.enabled) return
  // One fire stands for every time that was due, so they are all handled.
  const triggers = schedule.triggers.map((candidate) =>
    candidate.when.type === 'schedule' || candidate.when.type === 'once'
      ? { ...candidate, anchorAt: Math.max(candidate.anchorAt, fire.firedAt) }
      : candidate
  )
  store().update(schedule.id, { triggers, ...(isCompleted(triggers) && { enabled: false }) })
  const kind = trigger.when.type === 'once' ? 'once' : 'schedule'
  const request: RunRequest = {
    ...requestBy(kind, fire.dueAt),
    late: fire.kind === 'runLate',
    trigger: { kind, triggerId: trigger.id, detail: null, url: null }
  }
  if (fire.kind === 'missed') skip(schedule.id, request, t`this Mac was asleep or Mood Code was closed`)
  else requestRun(schedule.id, request)
}

export const requestOfEvent = (event: AutomationEvent, kind: RunTrigger['kind']): RunRequest => ({
  ...requestBy(kind, event.receivedAt),
  trigger: {
    kind,
    triggerId: event.triggerId,
    detail:
      event.event === null
        ? event.text
        : [eventLabel(event.event), event.reference, event.title].filter((part) => part !== null).join(' · '),
    url: event.url
  },
  eventId: event.id
})

const handleEvent = (event: AutomationEvent) => {
  const schedule = findSchedule(event.scheduleId)
  if (!schedule || schedule.history.some((run) => run.eventId === event.id)) return
  const request = requestOfEvent(event, event.event === null ? 'webCall' : 'github')
  if (!schedule.enabled || store().isAllPaused) skip(schedule.id, request, t`the automation was paused`)
  else requestRun(schedule.id, request)
}

let taking = false
// Set when more events may have come, or when some were not confirmed.
let hasMoreEvents = false
let saveNow: () => Promise<void> = () => Promise.resolve()

// Rust keeps an event until its run is in the saved state, so quitting in between loses none.
const takeEvents = async () => {
  hasMoreEvents = true
  if (taking) return
  taking = true
  try {
    while (hasMoreEvents) {
      hasMoreEvents = false
      const events = await ipc.automationEventsTake()
      if (events.length === 0) continue
      for (const event of events) handleEvent(event)
      await saveNow()
      await ipc.automationEventsDone(events.map((event) => event.id))
    }
  } catch (error) {
    hasMoreEvents = true
    console.error('Could not take the events of the automations', error)
  } finally {
    taking = false
  }
}

const loadStatus = () =>
  ipc
    .automationStatus()
    .then((status) => useSchedules.setState({ status }))
    .catch((error: unknown) => console.error('Could not read the state of the automations', error))

// `save` writes the app state; the module that does it imports this feature, so it is passed in.
export const startRuns = (save: () => Promise<void>) => {
  saveNow = save
  let cancelled = false
  going = goingRuns()
  lastPulse = Date.now()
  const timer = setInterval(pulse, PULSE_MS)
  const stops: Array<() => void> = [
    useApprovals.subscribe((state, previous) => {
      if (state.byThread !== previous.byThread) watchRequests()
    }),
    useQuestions.subscribe((state, previous) => {
      if (state.byThread !== previous.byThread) watchRequests()
    }),
    useSchedules.subscribe((state, previous) => {
      if (state.schedules === previous.schedules && state.isAllPaused === previous.isAllPaused) return
      going = goingRuns()
      syncSoon()
    }),
    useWorkspace.subscribe((state, previous) => {
      // Finishing a run changes the workspace again, so the check runs outside this notification.
      if (state.threads !== previous.threads && going.length > 0) queueMicrotask(checkRuns)
    })
  ]
  void Promise.all([
    ipc.onScheduleFired(handleFire),
    ipc.onScheduleFilesChanged(store().bumpFiles),
    ipc.onAutomationEvents(() => void takeEvents()),
    ipc.onAutomationStatus(() => void loadStatus())
  ])
    .then((unlisteners) => {
      if (cancelled) {
        for (const unlisten of unlisteners) unlisten()
        return
      }
      stops.push(...unlisteners)
      listening = true
      syncSoon()
      void takeEvents()
      void loadStatus()
      pump()
    })
    .catch((error: unknown) => console.error('Could not listen for automation runs', error))
  return () => {
    cancelled = true
    listening = false
    clearInterval(timer)
    clearTimeout(syncTimer)
    for (const stop of stops) stop()
    for (const waiting of [...approvalTimers.values(), ...settling.values()]) clearTimeout(waiting)
    approvalTimers.clear()
    settling.clear()
  }
}
