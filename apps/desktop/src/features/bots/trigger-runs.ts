import { plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { hasMail } from '@/features/orchestration/run-tree'
import { startBotWorker } from '@/features/orchestration/utils'
import { finalReply } from '@/features/orchestration/views'
import { MAX_QUEUED_EVENTS, PULSE_MS, RUNS_PER_HOUR, SETTLE_DELAY_MS } from '@/features/schedules/constants'
import { decideStart, nextTryAt, settledState, startedLastHour } from '@/features/schedules/engine'
import { runFacts } from '@/features/schedules/run-facts'
import { lastError } from '@/features/schedules/runs'
import { isRunAsking } from '@/features/threads/asking'
import { isRunning, onPromptGate, sendPrompt, sendQueuedNow } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { PromptRequest, Thread } from '@/features/workspace/types'
import { holdRemovalsWhile, isBeingRemoved } from '@/features/worktrees/removal'
import { ipc } from '@/lib/ipc'
import type { Bot, ChannelRequest, PullWords, ScheduleFire, Trigger, WorkEnd } from '@/lib/ipc'
import { isLimited, lowerAccess } from './caps'
import { chatForRequest, chatForTrigger } from './chat-threads'
import { referenceOf } from './chats'
import { STUCK_MS, TRIGGER_SYNC_DELAY_MS } from './constants'
import { addItem, itemsOf, patchItem } from './items'
import {
  addWaiting,
  closeRequest,
  promptNow,
  refuseReads,
  refusingAgent,
  requestAccessNow,
  startWaiting
} from './requests'
import { useBots } from './store'
import type { TriggerRun } from './types'
import {
  chatRunState,
  isBlocking,
  isEventRun,
  isTriggerLive,
  noteOfWork,
  pushNote,
  repliesDue,
  runRequestOf,
  splitReply,
  triggerEntries,
  triggerPrompt,
  turnReply
} from './views'
import type { TriggerOccasion } from './views'
import { tellWorkEnd } from './work-notices'

// Rust says when a time is due and which GitHub events arrived; this side decides whether a run starts, waits or is
// skipped, and sends it into a chat or a worker of the bot.

const store = () => useBots.getState()

const threadsNow = () => useWorkspace.getState().threads

const findThread = (id: string | null) => (id === null ? undefined : threadsNow().find((thread) => thread.id === id))

const findBot = (botId: string) => store().bots.find((bot) => bot.id === botId)

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const allRuns = () => Object.values(store().runs).flat()

const runsOf = (triggerId: string) => store().runs[triggerId] ?? []

const findRun = (triggerId: string, runId: string) => runsOf(triggerId).find((run) => run.id === runId)

type RunRequest = Pick<TriggerRun, 'kind' | 'dueAt' | 'late' | 'request'>

const newRun = (bot: Bot, trigger: Trigger, asked: RunRequest, patch: Partial<TriggerRun>): TriggerRun => ({
  id: newId(),
  botId: bot.id,
  triggerId: trigger.id,
  threadId: null,
  kind: asked.kind,
  dueAt: asked.dueAt,
  startedAt: Date.now(),
  endedAt: null,
  status: 'running',
  late: asked.late,
  reason: null,
  request: asked.request,
  requestId: asked.request?.id ?? null,
  detail: asked.request === null ? null : referenceOf(asked.request),
  url: asked.request?.url ?? null,
  failedTries: 0,
  retryAt: null,
  isStuck: false,
  costUsd: null,
  tokens: null,
  ...patch
})

const isWaitingTurn = (run: TriggerRun) => run.status === 'queued' && run.retryAt === null

const waitingCounts = (triggerId: string) => {
  const waiting = runsOf(triggerId).filter(isWaitingTurn)
  const events = waiting.filter(isEventRun).length
  return { times: waiting.length - events, events }
}

const recentStarts = () =>
  allRuns()
    .filter((run) => run.status !== 'skipped' && run.status !== 'queued')
    .map((run) => run.startedAt)

const isTriggerGoing = (trigger: Pick<Trigger, 'id' | 'overlap'>) =>
  runsOf(trigger.id).some((run) => isBlocking(run, trigger.overlap))

const requestRun = (bot: Bot, trigger: Trigger, asked: RunRequest) => {
  const isByHand = asked.kind === 'test'
  const decision = decideStart({
    overlap: isByHand && trigger.overlap === 'wait' ? 'skip' : trigger.overlap,
    isGoing: isTriggerGoing(trigger),
    isEvent: isEventRun(asked),
    hasOwnWorktree: trigger.workIn.type === 'worktree',
    waiting: waitingCounts(trigger.id),
    startedLastHour: startedLastHour(recentStarts(), Date.now())
  })
  if (decision.type === 'drop') {
    if (isByHand) {
      toast.error(t`The last run of this trigger is still going`)
      return
    }
    const reason =
      decision.why === 'running'
        ? t`the last run was still going`
        : plural(MAX_QUEUED_EVENTS, { one: '# run was already waiting', other: '# runs were already waiting' })
    closeRequest(asked.request, null)
    store().addRun(
      newRun(
        bot,
        trigger,
        { ...asked, request: null },
        {
          status: 'skipped',
          endedAt: Date.now(),
          reason,
          requestId: asked.request?.id ?? null,
          detail: asked.request === null ? null : referenceOf(asked.request),
          url: asked.request?.url ?? null
        }
      )
    )
    return
  }
  const isWaiting = decision.type === 'wait'
  const run = newRun(bot, trigger, asked, {
    status: isWaiting ? 'queued' : 'running',
    reason: !isWaiting
      ? null
      : decision.why === 'running'
        ? t`waits for the run before it`
        : t`waits: 60 runs started in the last hour`
  })
  store().addRun(run)
  if (!isWaiting) void launch(run)
}

export const testTrigger = async (bot: Bot, trigger: Trigger) => {
  const now = Date.now()
  try {
    const request = trigger.when.type === 'github' ? await ipc.botsTriggerTest(bot.id, trigger.id) : null
    requestRun(bot, trigger, { kind: 'test', dueAt: now, late: false, request })
  } catch (error) {
    toast.error(t`Could not test the trigger`, { description: errorText(error) })
  }
}

// What the owner started by hand runs on a trigger that is off too.
const isTurnedOff = (trigger: Trigger | undefined, run: TriggerRun) =>
  run.kind !== 'test' && (!trigger?.enabled || trigger.proposal !== null)

// Runs and later tries that wait for a trigger the owner turned off or removed end here, also of a paused bot.
const closeTurnedOff = () => {
  for (const run of allRuns()) {
    const trigger = findBot(run.botId)?.triggers.find((item) => item.id === run.triggerId)
    if (run.status !== 'queued' || !isTurnedOff(trigger, run)) continue
    const reason = trigger ? t`the trigger was turned off` : t`the trigger was deleted`
    store().updateRun(run.triggerId, run.id, {
      status: 'skipped',
      endedAt: Date.now(),
      retryAt: null,
      reason,
      request: null
    })
    closeRequest(run.request, null)
  }
}

// The oldest waiting run of each trigger starts once nothing holds it. A paused bot starts none.
const pump = () => {
  closeTurnedOff()
  const now = Date.now()
  for (const bot of store().bots) {
    if (bot.paused) continue
    for (const trigger of bot.triggers) {
      for (const run of [...runsOf(trigger.id)].reverse()) {
        if (run.status !== 'queued' || isTurnedOff(trigger, run)) continue
        if (startedLastHour(recentStarts(), now) >= RUNS_PER_HOUR) return
        const isParallel = trigger.overlap === 'parallel' && trigger.workIn.type === 'worktree'
        const isRetry = run.retryAt !== null
        if (isRetry ? (run.retryAt ?? 0) > now : !isParallel && isTriggerGoing(trigger)) continue
        store().updateRun(trigger.id, run.id, {
          status: 'running',
          retryAt: null,
          reason: null,
          // The failed try's thread would end this one before its own starts.
          ...(isRetry ? { threadId: null } : { startedAt: now })
        })
        void launch(run)
      }
    }
  }
}

// The agent reads the due time, so it is in the system locale whatever language the app shows.
const dueText = (dueAt: number) =>
  new Date(dueAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

const occasionOf = (run: TriggerRun): TriggerOccasion => {
  if (run.request) return { kind: 'event', request: run.request }
  return run.kind === 'test' ? { kind: 'test' } : { kind: 'scheduled', due: dueText(run.dueAt), late: run.late }
}

const textOf = (trigger: Trigger, run: TriggerRun) =>
  `${triggerPrompt(trigger.name, occasionOf(run), trigger.prompt)}${pushNote(trigger, run)}`

// Something the owner has to fix first; trying again would only repeat it.
class SetupError extends Error {}

// The access is looked up again here: the run may have waited since its event was let in.
const requestOf = (bot: Bot, trigger: Trigger, run: TriggerRun): PromptRequest => {
  const request = runRequestOf(trigger, run)
  if (!run.request) return request
  const access = requestAccessNow(bot, run.request)
  const login = run.request.requester ?? ''
  if (access === null) throw new SetupError(t`${login} is no longer on Who can ask`)
  const agent = isLimited({ request }) ? refusingAgent(bot) : null
  if (agent !== null) {
    refuseReads(run.request)
    throw new SetupError(t`${agent} can read any file on this Mac, so other people’s events do not run on it yet`)
  }
  return { ...request, access: lowerAccess(access, trigger.access) }
}

const deliver = async (bot: Bot, trigger: Trigger, run: TriggerRun) => {
  const request = requestOf(bot, trigger, run)
  const chatId = run.request ? chatForRequest(bot, run.request) : chatForTrigger(bot, trigger)
  const text = textOf(trigger, run)
  const { workIn } = trigger
  if (workIn.type === 'chat') {
    store().updateRun(trigger.id, run.id, { threadId: chatId })
    sendPrompt(chatId, { text, images: [], request })
    return
  }
  const chat = findThread(chatId)
  const project = bot.projects.find((candidate) => candidate.id === workIn.projectId)
  if (!chat) throw new Error(t`The bot’s chat could not be opened`)
  if (!project) throw new SetupError(t`Its project is no longer one of the bot’s projects`)
  const threadId = await startBotWorker(
    chat,
    {
      prompt: text,
      title: run.request ? `${trigger.name} · ${referenceOf(run.request)}` : trigger.name,
      project: project.name,
      workspace: workIn.type === 'worktree' ? 'own' : 'shared'
    },
    request
  )
  store().updateRun(trigger.id, run.id, { threadId })
}

const launch = async (run: TriggerRun) => {
  try {
    const bot = findBot(run.botId)
    const trigger = bot?.triggers.find((item) => item.id === run.triggerId)
    if (!bot || !trigger) throw new SetupError(t`The trigger was deleted`)
    await deliver(bot, trigger, run)
  } catch (error) {
    finish(run.triggerId, run.id, { status: 'failed', isFinal: error instanceof SetupError }, errorText(error), null)
  }
}

const stuckItemId = (runId: string) => `stuck-${runId}`

const closeStuckItem = (run: TriggerRun) => {
  const id = stuckItemId(run.id)
  if (itemsOf(run.botId).some((item) => item.id === id && item.state !== 'done'))
    patchItem(run.botId, id, { state: 'done' })
}

type End = { status: 'done' | 'failed' | 'stopped'; isFinal: boolean }

type Facts = Pick<TriggerRun, 'costUsd' | 'tokens'> & { reply: string | null; note?: string | null }

const finish = (triggerId: string, runId: string, end: End, reason: string | null, facts: Facts | null) => {
  const run = findRun(triggerId, runId)
  if (run?.status !== 'running') return
  const trigger = findBot(run.botId)?.triggers.find((item) => item.id === triggerId)
  const now = Date.now()
  askingSince.delete(runId)
  closeStuckItem(run)
  const retryAt = nextTryAt(end, run.failedTries + 1, trigger?.retries ?? 0, now)
  if (retryAt !== null) {
    store().updateRun(triggerId, runId, {
      status: 'queued',
      retryAt,
      reason,
      isStuck: false,
      failedTries: run.failedTries + 1
    })
    return
  }
  store().updateRun(triggerId, runId, {
    status: end.status,
    endedAt: now,
    reason,
    isStuck: false,
    request: null,
    costUsd: facts?.costUsd ?? null,
    tokens: facts?.tokens ?? null
  })
  const { threadId } = run
  const { reply = null, note = null } = facts ?? {}
  // Without words a service would hear that the work failed.
  const silent = run.request?.source === undefined && note === null ? null : 'Done.'
  if (end.status === 'done') closeRequest(run.request, reply ?? silent, { threadId, note })
  else closeRequest(run.request, null, { threadId })
  if (end.status === 'done')
    for (const item of itemsOf(run.botId))
      if (item.threadId === run.threadId && item.state === 'working' && item.request?.trigger === trigger?.name)
        patchItem(run.botId, item.id, { state: 'done' })
  if (end.status === 'failed' && run.threadId === null) {
    const name = trigger?.name ?? ''
    toast.error(t`Trigger ${name} failed`, { description: reason ?? undefined })
  }
  pump()
}

const goingRuns = () => allRuns().filter((run) => run.status === 'running')

let going: Array<TriggerRun> = []

const settling = new Map<string, ReturnType<typeof setTimeout>>()

const isChatRun = (thread: Thread) => thread.bot?.role === 'chat'

const NO_WORK: WorkEnd = { pullRequest: null, leftOut: [], hasCommits: false, hold: null, problem: null }

const endWork = async (
  run: TriggerRun,
  thread: Thread,
  bot: Bot,
  trigger: Trigger,
  words: PullWords | null
): Promise<WorkEnd> => {
  const { path, root } = thread.worktree ?? {}
  const worktree = root ?? path
  if (worktree == null) return { ...NO_WORK, problem: t`The worktree of this run could not be found` }
  const about = {
    title: run.request?.source === undefined ? trigger.name : (run.request.title ?? trigger.name),
    reference: run.request ? referenceOf(run.request) : null,
    url: run.request?.url ?? null,
    requester: run.request?.requester ?? null,
    words
  }
  if (isBeingRemoved(worktree)) return { ...NO_WORK, problem: t`The worktree of this run is being deleted` }
  return holdRemovalsWhile(worktree, () =>
    ipc.botsWorkEnd(bot.id, trigger.id, { worktree, endedAt: thread.lastTurnEndedAt }, about)
  ).catch((error: unknown) => ({ ...NO_WORK, problem: errorText(error) }))
}

const ending = new Set<string>()

const finishWork = async (run: TriggerRun, thread: Thread, facts: Facts) => {
  const bot = findBot(run.botId)
  const trigger = bot?.triggers.find((item) => item.id === run.triggerId)
  const isOwnTree = trigger?.workIn.type === 'worktree'
  const { reply, words } = splitReply(facts.reply)
  ending.add(run.id)
  const end = bot && trigger && isOwnTree ? await endWork(run, thread, bot, trigger, words) : NO_WORK
  ending.delete(run.id)
  tellWorkEnd(thread.id, end)
  const wantsPullRequest = bot?.commitsWork === true && trigger?.pullRequestsIn != null
  const note = noteOfWork(end, wantsPullRequest)
  finish(run.triggerId, run.id, { status: 'done', isFinal: false }, null, { ...facts, reply, note })
}

const settleWorkerRun = (run: TriggerRun) => {
  settling.delete(run.id)
  if (run.threadId === null) return
  const state = settledState(threadsNow(), run.threadId, hasMail)
  const thread = findThread(run.threadId)
  if (state.state !== 'settled' || !thread) return
  const { costUsd, tokens } = runFacts(threadsNow(), run.threadId, run.startedAt)
  const facts = { costUsd, tokens, reply: finalReply(thread.items) }
  if (state.status === 'done') {
    void finishWork(run, thread, facts)
    return
  }
  const reason = state.status === 'failed' ? lastError(thread) : null
  finish(run.triggerId, run.id, { status: state.status, isFinal: false }, reason, facts)
}

const checkRun = (run: TriggerRun) => {
  if (run.threadId === null || ending.has(run.id)) return
  const thread = findThread(run.threadId)
  if (!thread) {
    finish(run.triggerId, run.id, { status: 'failed', isFinal: true }, t`its thread was deleted`, null)
    return
  }
  if (isChatRun(thread)) {
    const state = chatRunState(thread, run.id)
    if (state.state === 'gone')
      finish(run.triggerId, run.id, { status: 'stopped', isFinal: true }, t`its prompt was removed`, null)
    if (state.state !== 'ended') return
    const { status, costUsd, tokens, promptId } = state
    const reason = status === 'failed' ? lastError(thread) : null
    finish(run.triggerId, run.id, { status, isFinal: false }, reason, {
      costUsd,
      tokens,
      reply: turnReply(thread.items, promptId)
    })
    return
  }
  const state = settledState(threadsNow(), run.threadId, hasMail)
  if (state.state === 'going') {
    clearTimeout(settling.get(run.id))
    settling.delete(run.id)
  } else if (!settling.has(run.id))
    settling.set(
      run.id,
      setTimeout(() => settleWorkerRun(run), SETTLE_DELAY_MS)
    )
}

const checkRuns = () => {
  for (const run of going) checkRun(run)
}

const askingSince = new Map<string, number>()

// The board shows a worker that asks by its own item; a chat has none, so it gets one until it is answered.
const markStuck = (run: TriggerRun, threadId: string) => {
  store().updateRun(run.triggerId, run.id, { isStuck: true })
  if (itemsOf(run.botId).some((item) => item.threadId === threadId && item.state !== 'done')) return
  const trigger = findBot(run.botId)?.triggers.find((item) => item.id === run.triggerId)
  if (!trigger) return
  const { name } = trigger
  addItem({
    id: stuckItemId(run.id),
    botId: run.botId,
    title: run.detail === null ? name : `${name} · ${run.detail}`,
    by: 'bot',
    state: 'needsYou',
    threadId,
    request: runRequestOf(trigger, run)
  })
}

const checkStuck = (now: number) => {
  for (const run of going) {
    if (run.threadId === null) continue
    if (!isRunAsking(threadsNow(), run.threadId)) {
      askingSince.delete(run.id)
      if (!run.isStuck) continue
      store().updateRun(run.triggerId, run.id, { isStuck: false })
      closeStuckItem(run)
      continue
    }
    const since = askingSince.get(run.id) ?? now
    askingSince.set(run.id, since)
    if (!run.isStuck && now - since >= STUCK_MS) markStuck(run, run.threadId)
  }
}

// Chats that still held a request when the app quit. Their queue would otherwise wait for the owner's next prompt.
const toResume = new Set<string>()

const RESUME_AFTER_MS = 30_000

const resumeQueues = (now: number) => {
  for (const thread of threadsNow()) {
    if (thread.bot?.role !== 'chat' || isRunning(thread) || thread.limit?.resumeAt != null) continue
    const next = thread.queue.find((prompt) => prompt.request !== undefined)
    if (!next || findBot(thread.bot.botId)?.paused !== false) continue
    const hasFailed = thread.lastTurnStatus === 'failed' && now - (thread.lastTurnEndedAt ?? now) > RESUME_AFTER_MS
    if (!hasFailed && !toResume.has(thread.id)) continue
    toResume.delete(thread.id)
    sendQueuedNow(thread.id, next.id)
  }
}

const pulse = () => {
  const now = Date.now()
  checkRuns()
  checkStuck(now)
  resumeQueues(now)
  pump()
  startWaiting(now)
}

const threadOfRun = (run: TriggerRun) =>
  threadsNow().find(
    (thread) =>
      thread.bot?.botId === run.botId &&
      (thread.queue.some((prompt) => prompt.request?.runId === run.id) ||
        thread.items.some((item) => item.kind === 'user' && item.request?.runId === run.id))
  )

// Quitting between taking a run and sending it leaves it running without a thread, so it goes back in the queue.
const recover = () => {
  for (const run of goingRuns()) {
    if (run.threadId !== null) continue
    const thread = threadOfRun(run)
    if (thread) store().updateRun(run.triggerId, run.id, { threadId: thread.id })
    else store().updateRun(run.triggerId, run.id, { status: 'queued', reason: t`Mood Code was closed` })
  }
  for (const thread of threadsNow()) if (thread.bot?.role === 'chat' && thread.queue.length > 0) toResume.add(thread.id)
}

const handleFire = (fire: ScheduleFire) => {
  const bot = findBot(fire.ownerId)
  const trigger = bot?.triggers.find((item) => item.id === fire.triggerId)
  if (!bot || !trigger || !isTriggerLive(bot, trigger)) return
  requestRun(bot, trigger, { kind: 'schedule', dueAt: fire.dueAt, late: fire.kind === 'runLate', request: null })
}

const isKnownRequest = (request: ChannelRequest) =>
  allRuns().some((run) => run.requestId === request.id) ||
  store().waiting.some((waiting) => waiting.id === request.id) ||
  threadsNow().some(
    (thread) =>
      thread.bot?.botId === request.botId &&
      (thread.queue.some((prompt) => prompt.request?.requestId === request.id) ||
        thread.items.some((item) => item.kind === 'user' && item.request?.requestId === request.id))
  )

// Whether the request is dealt with. One for a paused bot stays with Rust until the bot goes on.
const handleRequest = (request: ChannelRequest) => {
  const bot = findBot(request.botId)
  if (bot?.paused) return false
  if (!bot) {
    closeRequest(request, null)
    return true
  }
  if (isKnownRequest(request)) return true
  if (request.source === undefined && request.triggerId === null) {
    addWaiting(request)
    return true
  }
  const trigger = bot.triggers.find((item) => item.id === request.triggerId)
  if (!trigger || !isTriggerLive(bot, trigger)) closeRequest(request, null)
  else requestRun(bot, trigger, { kind: request.source ?? 'github', dueAt: request.receivedAt, late: false, request })
  return true
}

// A request that Rust handed over and that no run has any more was lost on the way, and still gets its one answer.
const tellKnownRequests = () => {
  const ids = allRuns().flatMap((run) =>
    run.request?.source !== undefined && (run.status === 'queued' || run.status === 'running') ? [run.request.id] : []
  )
  ipc
    .botsServiceRequestsKnown(ids)
    .catch((error: unknown) => console.error('Could not say which requests still go', error))
}

let taking = false
let isTakeAsked = false
let saveNow: () => Promise<void> = () => Promise.resolve()

// Rust keeps a request until it is in the saved state, so quitting in between loses none and sends none twice.
export const takeRequests = async () => {
  if (!store().isLoaded) return
  if (taking) {
    isTakeAsked = true
    return
  }
  taking = true
  try {
    do {
      isTakeAsked = false
      const [ofGithub, ofServices] = await Promise.all([ipc.botsRequestsTake(), ipc.botsServiceRequests()])
      const idsOf = (requests: ReadonlyArray<ChannelRequest>) => requests.filter(handleRequest).map(({ id }) => id)
      const github = idsOf(ofGithub)
      const services = idsOf(ofServices)
      if (github.length + services.length === 0) continue
      await saveNow()
      if (github.length > 0) await ipc.botsRequestsDone(github)
      if (services.length > 0) await ipc.botsServiceRequestsDone(services)
    } while (isTakeAsked)
  } catch (error) {
    console.error('Could not take the requests for bots', error)
  } finally {
    taking = false
  }
}

const posted = new Set<string>()

const postReplies = (thread: Thread) => {
  for (const due of repliesDue(thread.items, posted)) {
    posted.add(due.requestId)
    ipc.botsGithubReply(due.requestId, due.text, null).catch((error: unknown) => {
      const name = findBot(thread.bot?.botId ?? '')?.name ?? ''
      toast.error(t`Could not post ${name}’s reply on GitHub`, { description: errorText(error) })
    })
  }
}

let syncTimer: ReturnType<typeof setTimeout> | undefined
// Rust fires runs missed while the app was closed as soon as it has the list, so it waits for the listener and bots.
let listening = false

const syncSoon = () => {
  if (!listening || !store().isLoaded) return
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    ipc
      .schedulerSyncTriggers(triggerEntries(store().bots, store().runs))
      .catch((error: unknown) => console.error('Could not sync the bot triggers', error))
  }, TRIGGER_SYNC_DELAY_MS)
}

const pausedIds = (bots: ReadonlyArray<Bot>) => bots.flatMap((bot) => (bot.paused ? [bot.id] : [])).join()

// `save` writes the app state; the module that does it imports this feature, so it is passed in.
export const startTriggerRuns = (save: () => Promise<void>) => {
  saveNow = save
  onPromptGate(promptNow)
  let cancelled = false
  let timer: ReturnType<typeof setInterval> | undefined
  const begin = () => {
    if (cancelled || timer !== undefined || !store().isLoaded) return
    recover()
    tellKnownRequests()
    going = goingRuns()
    timer = setInterval(pulse, PULSE_MS)
    pulse()
    syncSoon()
    void takeRequests()
  }
  const stops: Array<() => void> = [
    useBots.subscribe((state, previous) => {
      if (state.runs !== previous.runs) going = goingRuns()
      if (state.isLoaded && !previous.isLoaded) queueMicrotask(begin)
      if (state.bots === previous.bots && state.runs === previous.runs) return
      syncSoon()
      if (pausedIds(state.bots) !== pausedIds(previous.bots)) void takeRequests()
    }),
    useWorkspace.subscribe((state, previous) => {
      if (state.threads === previous.threads) return
      let hasTurnEnded = false
      for (const thread of state.threads) {
        if (!thread.bot) continue
        const before = previous.threads.find((candidate) => candidate.id === thread.id)
        if (before && before.lastTurnEndedAt !== thread.lastTurnEndedAt) {
          postReplies(thread)
          hasTurnEnded = true
        }
      }
      if (hasTurnEnded) queueMicrotask(startWaiting)
      // Ending a run changes the bots store, so the check runs outside this notification.
      if (going.length > 0) queueMicrotask(checkRuns)
    })
  ]
  void Promise.all([ipc.onBotTriggerFired(handleFire), ipc.onBotRequests(() => void takeRequests())])
    .then((unlisteners) => {
      if (cancelled) {
        for (const unlisten of unlisteners) unlisten()
        return
      }
      stops.push(...unlisteners)
      listening = true
      begin()
      syncSoon()
    })
    .catch((error: unknown) => console.error('Could not listen for bot triggers', error))
  return () => {
    cancelled = true
    listening = false
    clearInterval(timer)
    clearTimeout(syncTimer)
    for (const stop of stops) stop()
    for (const waiting of settling.values()) clearTimeout(waiting)
    settling.clear()
    askingSince.clear()
    toResume.clear()
  }
}
