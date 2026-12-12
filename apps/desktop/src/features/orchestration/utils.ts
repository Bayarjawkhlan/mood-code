import { plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useBots } from '@/features/bots/store'
import type { BotSource } from '@/features/bots/types'
import {
  isTriggerLive,
  lowerAccess,
  pickBotProject,
  repeatFromToolArgs,
  repeatText,
  workInFromToolArgs
} from '@/features/bots/views'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { isSignedIn, providerLabel } from '@/features/models/utils'
import { useSettings } from '@/features/settings/store'
import { accountLabel } from '@/features/threads/fallback'
import {
  isRunning,
  onTurnEnd,
  sendPrompt,
  startQueued,
  threadChoice,
  threadRootIn,
  wakeThread
} from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type {
  ChatItem,
  ProjectId,
  PromptRequest,
  Thread,
  ThreadParent,
  TurnStatus,
  UserItem
} from '@/features/workspace/types'
import { titleFromPrompt } from '@/features/workspace/utils'
import { worktreeSlug } from '@/features/worktrees/names'
import { defaultBase, newThreadWorktree } from '@/features/worktrees/utils'
import { ipc } from '@/lib/ipc'
import type { Access, Bot, SubThreadPlanRequest, ThreadToolCall, ThreadToolReply, Trigger } from '@/lib/ipc'
import { DEFAULT_WAIT_SECONDS, MAX_PROMPT_CHARS, MAX_TITLE_CHARS, MAX_WAIT_SECONDS } from './constants'
import {
  childrenOf,
  clip,
  finalReply,
  isBusy,
  lastMessages,
  latestUserPrompt,
  readCount,
  threadLine,
  toStart,
  wakePrompt
} from './views'

type Json = Record<string, unknown>

class Refusal extends Error {}

const refuse = (text: string): never => {
  throw new Refusal(text)
}

const ok = (text: string): ThreadToolReply => ({ text, isError: false })

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

const argsOf = (raw: unknown): Json =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Json) : {}

const stringArg = (args: Json, key: string) => {
  const value = args[key]
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

const accountOf = (thread: Thread) => {
  const choice = threadChoice(thread)
  const instance = useProviders.getState().instances.find((candidate) => candidate.id === choice.instanceId)
  return instance ? accountLabel(instance.displayName, providerLabel(instance.kind)) : providerLabel(thread.agent)
}

// A thread may reach its own sub-threads, and its parent when it is one; never the user's other threads.
const reachable = (caller: Thread, targetId: string) => {
  const target = findThread(targetId)
  if (!target) return refuse(`No thread ${targetId}. thread_list shows the threads you can reach.`)
  if (target.parent?.threadId === caller.id || caller.parent?.threadId === target.id) return target
  return refuse(
    `Thread ${targetId} is not one of your sub-threads or your parent. thread_list shows the ones you can reach.`
  )
}

const markDelivered = (parentId: string, threadIds: ReadonlySet<string>) =>
  useWorkspace.getState().changeThread(parentId, (thread) => ({
    ...thread,
    items: thread.items.map((item) =>
      item.kind === 'threadResult' && !item.delivered && threadIds.has(item.threadId)
        ? { ...item, delivered: true }
        : item
    )
  }))

const parentFolder = (parent: Thread) => {
  const root = threadRootIn(useWorkspace.getState().projects, parent)
  return root ?? refuse('This thread has no folder on this computer, so it cannot start sub-threads.')
}

// Where a bot's worker came from when the owner did not ask in the chat, with the most access it gives. `request`
// rides on the worker's first prompt when its reply is posted back.
type WorkerOrigin = { source: BotSource; requester: string | null; access: Access; request?: PromptRequest }

// A worker the chat starts while answering someone else keeps that person and their cap.
const turnOrigin = (chat: Thread): WorkerOrigin | null => {
  const prompt = chat.items.findLast((item): item is UserItem => item.kind === 'user')
  const request = prompt?.request
  if (!request?.access) return null
  return { source: request.source, requester: request.requester ?? request.trigger, access: request.access }
}

const planRequest = (
  parent: Thread,
  args: Json,
  workspace: ThreadParent['workspace'],
  origin: WorkerOrigin | null
): SubThreadPlanRequest => {
  const { instances, statuses, usage } = useProviders.getState()
  const { subThreadsMax, subThreadDepth, subThreadsOtherProviders } = useSettings.getState()
  const choice = threadChoice(parent)
  const kind = instances.find((instance) => instance.id === choice.instanceId)?.kind ?? parent.agent
  const children = childrenOf(useWorkspace.getState().threads, parent.id)
  return {
    parentInstanceId: choice.instanceId,
    parentKind: kind,
    parentAccess: origin ? lowerAccess(choice.access, origin.access) : choice.access,
    parentDepth: parent.parent?.depth ?? 0,
    running: children.filter(isBusy).length,
    limits: { maxRunning: subThreadsMax, maxDepth: subThreadDepth, otherProviders: subThreadsOtherProviders },
    workspace,
    hint: stringArg(args, 'provider'),
    latestPrompt: latestUserPrompt(parent.items),
    // A status not read yet counts as signed in; the CLI reports its own sign-in error.
    accounts: instances
      .filter(
        (instance) => instance.enabled && (statuses[instance.id] === undefined || isSignedIn(statuses[instance.id]))
      )
      .map((instance) => ({
        instanceId: instance.id,
        kind: instance.kind,
        windows: usage[instance.id]?.windows ?? []
      })),
    now: Date.now()
  }
}

const subThreadPrompt = (prompt: string, parent: Thread, workspace: ThreadParent['workspace'], readOnly: boolean) => {
  const where =
    workspace === 'own'
      ? 'You work in your own git worktree, which starts from the parent thread’s files.'
      : readOnly
        ? 'You work in the parent thread’s folder with read-only access: read and report, do not edit files.'
        : 'You work in the parent thread’s folder, which the parent may be editing too.'
  return `[Sub-thread of "${parent.title}" (${parent.id}). ${where} Your final reply is posted back to the parent.]\n\n${prompt}`
}

type Placement = Partial<Pick<Thread, 'worktree' | 'cwd' | 'projectId' | 'bot'>>

// A bot's chat works in its home folder, so its workers start from one of the bot's projects instead: a new
// worktree from the project's checked-out branch, made on the worker's first send, or the project folder itself.
const botWorkerPlacement = async (
  caller: Thread,
  args: Json,
  workspace: ThreadParent['workspace'],
  title: string,
  origin: WorkerOrigin | null
): Promise<{ placement: Placement; where: string }> => {
  const botId = caller.bot?.botId ?? ''
  const bot = useBots.getState().bots.find((candidate) => candidate.id === botId) ?? refuse('This bot was deleted.')
  const picked = pickBotProject(bot, useWorkspace.getState().projects, stringArg(args, 'project'))
  if ('refusal' in picked) return refuse(picked.refusal)
  const { project } = picked
  const link: Placement['bot'] = {
    botId,
    role: 'worker',
    source: origin?.source ?? 'chat',
    requester: origin?.requester ?? null
  }
  if (workspace === 'shared') {
    return {
      placement: { projectId: project.id as ProjectId, bot: link },
      where: `You work in the ${project.name} project folder, which the owner may be editing too.`
    }
  }
  const branches = await ipc.gitBranches(project.path).catch(() => null)
  const base = branches ? defaultBase(branches) : null
  if (base === null)
    return refuse(`${project.name} is not a git repository with a branch, so a worker cannot get its own worktree.`)
  return {
    placement: { projectId: project.id as ProjectId, worktree: newThreadWorktree(title, base), bot: link },
    where: `You work in your own git worktree of ${project.name}, on a new branch from ${base}.`
  }
}

const workerPrompt = (prompt: string, parent: Thread, where: string, readOnly: boolean) => {
  const access = readOnly ? ' Your access is read-only: read and report, do not edit files.' : ''
  return `[Worker of the bot chat "${parent.title}" (${parent.id}). ${where}${access} Your final reply is posted back to the chat.]\n\n${prompt}`
}

type Spawned = { thread: Thread; access: Access; queued: boolean }

const spawnSubThread = async (caller: Thread, args: Json, given: WorkerOrigin | null): Promise<Spawned> => {
  const prompt = stringArg(args, 'prompt') ?? refuse('thread_create needs a prompt.')
  if (prompt.length > MAX_PROMPT_CHARS) refuse(`The prompt is longer than ${MAX_PROMPT_CHARS} characters.`)
  const rawWorkspace = args.workspace ?? 'own'
  if (rawWorkspace !== 'own' && rawWorkspace !== 'shared') refuse('workspace must be "own" or "shared".')
  const workspace = rawWorkspace === 'shared' ? 'shared' : 'own'
  const isBotChat = caller.bot?.role === 'chat'
  const origin = given ?? (isBotChat ? turnOrigin(caller) : null)
  const folder = isBotChat ? null : parentFolder(caller)
  const id = newId()
  const title = clip(stringArg(args, 'title') ?? titleFromPrompt(prompt), MAX_TITLE_CHARS).split('\n')[0] ?? ''
  const botWorker = isBotChat ? await botWorkerPlacement(caller, args, workspace, title, origin) : null
  const plan = await ipc.threadsPlan(planRequest(caller, args, workspace, origin))
  if (plan.type === 'refused') return refuse(plan.reason)

  const choice: ModelChoice = {
    instanceId: plan.instanceId,
    model: null,
    effort: null,
    fast: false,
    ultracode: false,
    access: plan.access
  }
  const now = Date.now()
  const parentLink: ThreadParent = {
    threadId: caller.id,
    depth: plan.depth,
    workspace,
    reason: plan.reason,
    ...(plan.queued && { waiting: true })
  }
  let placement: Placement = botWorker?.placement ?? (folder === null ? {} : { cwd: folder })
  if (workspace === 'own' && folder !== null) {
    const { worktreeBranchPrefix, worktreeLocation } = useSettings.getState()
    const branch = `${worktreeBranchPrefix.trim()}${worktreeSlug(title, id)}`
    try {
      const made = await ipc.worktreeFromParent(
        folder,
        caller.projectId ?? 'scratch',
        id,
        branch,
        worktreeLocation.trim() === '' ? null : worktreeLocation
      )
      placement = { worktree: { base: made.base, branch: made.branch, path: made.path, root: made.root } }
    } catch (error) {
      return refuse(error instanceof Error ? error.message : String(error))
    }
  }
  const readOnly = plan.access === 'supervised' && workspace === 'shared'
  const text = botWorker
    ? workerPrompt(prompt, caller, botWorker.where, readOnly)
    : subThreadPrompt(prompt, caller, workspace, readOnly)
  const thread: Thread = {
    id,
    projectId: caller.projectId,
    scratchPath: null,
    title,
    agent: plan.kind,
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
    queue: plan.queued ? [{ id: newId(), text, images: [], ...(origin?.request && { request: origin.request }) }] : [],
    unread: false,
    items: [],
    subThreads: [],
    parent: parentLink,
    ...placement
  }
  useWorkspace.getState().addThread(thread)
  if (!plan.queued) sendPrompt(id, { text, images: [], ...(origin?.request && { request: origin.request }) })
  return { thread, access: plan.access, queued: plan.queued }
}

const createSubThread = async (caller: Thread, args: Json) => {
  const { thread, access, queued } = await spawnSubThread(caller, args, null)
  const { id, title } = thread
  const workspace = thread.parent?.workspace ?? 'own'
  const account = accountOf(thread)
  const start = queued
    ? `It waits for a free slot: at most ${useSettings.getState().subThreadsMax} sub-threads run at once per thread.`
    : 'It is working now.'
  return ok(
    `Created sub-thread ${id} "${title}" on ${account}, workspace ${workspace}, access ${access}. ${start} Its final reply is posted back to you when it finishes a turn; thread_wait blocks for it if you must.`
  )
}

// A trigger's worker: a sub-thread of the bot's chat, as if the chat had called thread_create. Throws the refusal text.
export const startBotWorker = async (
  chat: Thread,
  task: { prompt: string; title: string; project: string; workspace: ThreadParent['workspace'] },
  origin: WorkerOrigin
) => (await spawnSubThread(chat, task, origin)).thread.id

const botOfChat = (caller: Thread): Bot => {
  if (caller.bot?.role !== 'chat') return refuse('Only a bot’s own chat can use the bot tools.')
  const { botId } = caller.bot
  return useBots.getState().bots.find((bot) => bot.id === botId) ?? refuse('This bot was deleted.')
}

const nextRunText = async (trigger: Trigger) => {
  if (trigger.when.type !== 'schedule') return 'when its event happens'
  const [next] = await ipc.schedulePreview(trigger.when.repeat, 1).catch(() => [])
  return next === undefined
    ? 'not scheduled'
    : new Date(next).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

const workInText = (bot: Bot, trigger: Trigger) => {
  if (trigger.workIn.type === 'chat') return 'posts into this chat'
  const { projectId } = trigger.workIn
  const project = bot.projects.find((candidate) => candidate.id === projectId)?.name ?? 'a removed project'
  return trigger.workIn.type === 'worktree'
    ? `starts a worker in a new worktree of ${project}`
    : `starts a worker in ${project}'s checkout`
}

const whenText = (trigger: Trigger) =>
  trigger.when.type === 'schedule' ? repeatText(trigger.when.repeat) : `on GitHub ${trigger.when.event}`

const createBotTrigger = async (caller: Thread, args: Json) => {
  const bot = botOfChat(caller)
  const name = stringArg(args, 'name') ?? refuse('bot_trigger_create needs a name.')
  const prompt = stringArg(args, 'prompt') ?? refuse('bot_trigger_create needs a prompt.')
  const repeat = repeatFromToolArgs(args)
  if ('refusal' in repeat) return refuse(repeat.refusal)
  const workIn = workInFromToolArgs(bot, useWorkspace.getState().projects, args)
  if ('refusal' in workIn) return refuse(workIn.refusal)
  const trigger = await ipc
    .botsTriggerSave(bot.id, null, {
      name,
      prompt,
      when: { type: 'schedule', repeat },
      workIn,
      access: bot.accessOwner,
      enabled: true
    })
    .catch((error: unknown) => refuse(error instanceof Error ? error.message : String(error)))
  const next = await nextRunText(trigger)
  const paused = bot.paused ? ' The bot is paused, so it fires only once the owner resumes it.' : ''
  return ok(
    `Created trigger "${trigger.name}": runs ${whenText(trigger)} and ${workInText(bot, trigger)}. Next run: ${next}.${paused} The owner can edit, pause or delete it in your Triggers section.`
  )
}

const listBotTriggers = async (caller: Thread) => {
  const bot = botOfChat(caller)
  if (bot.triggers.length === 0) return ok('You have no triggers yet.')
  const { runs } = useBots.getState()
  const lines = await Promise.all(
    bot.triggers.map(async (trigger) => {
      const last = runs[trigger.id]?.[0]
      const lastText = last
        ? `last ran ${new Date(last.startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} (${last.status})`
        : 'never ran'
      const state = isTriggerLive(bot, trigger)
        ? `on, next ${await nextRunText(trigger)}`
        : bot.paused
          ? 'paused with the bot'
          : 'off'
      return `- ${trigger.name} (${trigger.id}): ${whenText(trigger)}, ${workInText(bot, trigger)}; ${state}; ${lastText}`
    })
  )
  return ok(lines.join('\n'))
}

const sendToThread = (caller: Thread, args: Json) => {
  const targetId = stringArg(args, 'threadId') ?? refuse('thread_send needs a threadId.')
  const message = stringArg(args, 'message') ?? refuse('thread_send needs a message.')
  if (message.length > MAX_PROMPT_CHARS) refuse(`The message is longer than ${MAX_PROMPT_CHARS} characters.`)
  const target = reachable(caller, targetId)
  const busy = isRunning(target)
  sendPrompt(target.id, { text: `[Message from thread "${caller.title}" (${caller.id})]\n\n${message}`, images: [] })
  return ok(
    busy
      ? `Queued: ${target.id} is working and gets it when its turn ends.`
      : `Sent: ${target.id} is working on it now.`
  )
}

const readThread = (caller: Thread, args: Json) => {
  const targetId = stringArg(args, 'threadId') ?? refuse('thread_read needs a threadId.')
  const target = reachable(caller, targetId)
  const role = target.parent?.threadId === caller.id ? 'sub-thread' : 'parent'
  if (role === 'sub-thread') markDelivered(caller.id, new Set([target.id]))
  const messages = lastMessages(target.items, readCount(args.messages))
  const body = messages.length === 0 ? 'No messages yet.' : messages.join('\n\n')
  return ok(`${threadLine({ thread: target, account: accountOf(target), role })}\n\n${body}`)
}

const listThreads = (caller: Thread) => {
  const threads = useWorkspace.getState().threads
  const lines = childrenOf(threads, caller.id).map((thread) =>
    threadLine({ thread, account: accountOf(thread), role: 'sub-thread' })
  )
  const parent = caller.parent ? threads.find((thread) => thread.id === caller.parent?.threadId) : undefined
  if (parent) lines.unshift(threadLine({ thread: parent, account: accountOf(parent), role: 'parent' }))
  return ok(lines.length === 0 ? 'You have no sub-threads yet. thread_create starts one.' : lines.join('\n'))
}

type Waiter = { ids: ReadonlySet<string>; settle: () => void }

const waiters = new Set<Waiter>()

const resultsOf = (ids: ReadonlyArray<string>) =>
  ids.map((id) => {
    const thread = findThread(id)
    if (!thread) return `Sub-thread ${id} was deleted.`
    const reply = finalReply(thread.items)
    const line = threadLine({ thread, account: accountOf(thread), role: 'sub-thread' })
    return `${line}\n${reply === null ? 'No reply yet.' : clip(reply, 16_000)}`
  })

const waitForThreads = async (caller: Thread, args: Json) => {
  const children = childrenOf(useWorkspace.getState().threads, caller.id)
  const asked = Array.isArray(args.threadIds) ? args.threadIds.filter((id): id is string => typeof id === 'string') : []
  for (const id of asked) reachable(caller, id)
  const ids = asked.length > 0 ? asked : children.filter(isBusy).map((child) => child.id)
  if (ids.length === 0) return ok('None of your sub-threads is working.')
  const seconds =
    typeof args.timeoutSeconds === 'number' && Number.isFinite(args.timeoutSeconds)
      ? Math.min(MAX_WAIT_SECONDS, Math.max(1, Math.round(args.timeoutSeconds)))
      : DEFAULT_WAIT_SECONDS
  const allIdle = () => ids.every((id) => !isBusyById(id))
  if (!allIdle()) {
    await new Promise<void>((resolve) => {
      const waiter: Waiter = { ids: new Set(ids), settle: () => undefined }
      const timer = setTimeout(() => {
        waiters.delete(waiter)
        resolve()
      }, seconds * 1000)
      waiter.settle = () => {
        if (!allIdle()) return
        clearTimeout(timer)
        waiters.delete(waiter)
        resolve()
      }
      waiters.add(waiter)
    })
  }
  markDelivered(caller.id, new Set(ids))
  const still = ids.filter(isBusyById)
  const head = still.length > 0 ? `Timed out after ${seconds} s; still working: ${still.join(', ')}.` : 'All finished.'
  return ok(`${head}\n\n${resultsOf(ids).join('\n\n')}`)
}

const isBusyById = (id: string) => {
  const thread = findThread(id)
  return thread !== undefined && isBusy(thread)
}

const handleCall = async ({ callId, threadId, tool, args }: ThreadToolCall) => {
  const reply = async (): Promise<ThreadToolReply> => {
    const caller = findThread(threadId) ?? refuse('This thread was deleted.')
    const parsed = argsOf(args)
    switch (tool) {
      case 'thread_create':
        return createSubThread(caller, parsed)
      case 'thread_send':
        return sendToThread(caller, parsed)
      case 'thread_read':
        return readThread(caller, parsed)
      case 'thread_wait':
        return waitForThreads(caller, parsed)
      case 'thread_list':
        return listThreads(caller)
      case 'bot_trigger_create':
        return createBotTrigger(caller, parsed)
      case 'bot_trigger_list':
        return listBotTriggers(caller)
    }
  }
  const answer = await reply().catch((error: unknown): ThreadToolReply => ({
    text: error instanceof Refusal ? error.message : `Mood Code could not do that: ${String(error)}`,
    isError: true
  }))
  await ipc.threadsReply(callId, answer).catch((error: unknown) => console.error('Thread tool reply failed', error))
}

const appendResult = (parentId: string, item: Extract<ChatItem, { kind: 'threadResult' }>) =>
  useWorkspace.getState().changeThread(parentId, (thread) => ({ ...thread, items: [...thread.items, item] }))

// `awaited`: a thread_wait of the parent hands it this result, so no turn is started for it.
const postResult = async (sub: Thread, status: TurnStatus, awaited: boolean) => {
  const parent = sub.parent ? findThread(sub.parent.threadId) : undefined
  if (!parent) return
  const post = await ipc.threadsResult({
    threadId: sub.id,
    title: sub.title,
    outcome: status,
    reply: finalReply(sub.items),
    parentRunning: isRunning(parent),
    wake: parent.wakeOnResults !== false && !awaited
  })
  appendResult(parent.id, {
    id: newId(),
    kind: 'threadResult',
    threadId: sub.id,
    title: sub.title,
    text: post.text,
    delivered: post.wake === 'now' || awaited
  })
  if (post.wake === 'now' && !wakeThread(parent.id, wakePrompt([post.text]))) markUndelivered(parent.id, sub.id)
}

const markUndelivered = (parentId: string, subId: string) =>
  useWorkspace.getState().changeThread(parentId, (thread) => ({
    ...thread,
    items: thread.items.map((item) =>
      item.kind === 'threadResult' && item.threadId === subId && item.delivered ? { ...item, delivered: false } : item
    )
  }))

// Results that came while the parent was mid-turn go to it together once that turn ends.
const deliverPending = (parentId: string) => {
  const parent = findThread(parentId)
  if (!parent || isRunning(parent) || parent.wakeOnResults === false || parent.queue.length > 0) return
  const pending = parent.items.filter(
    (item): item is Extract<ChatItem, { kind: 'threadResult' }> => item.kind === 'threadResult' && !item.delivered
  )
  if (pending.length === 0) return
  markDelivered(parentId, new Set(pending.map((item) => item.threadId)))
  wakeThread(parentId, wakePrompt(pending.map((item) => item.text)))
}

const handleTurnEnd = (threadId: string, status: TurnStatus) => {
  const thread = findThread(threadId)
  if (!thread) return
  const awaited = [...waiters].some((waiter) => waiter.ids.has(threadId))
  for (const waiter of [...waiters]) waiter.settle()
  if (thread.parent)
    void postResult(thread, status, awaited).catch((error: unknown) =>
      console.error('Posting a sub-thread result failed', error)
    )
  if (status === 'done') deliverPending(threadId)
}

let reconciling = false

// Starts waiting sub-threads as slots free up: a turn ending, a sub-thread deleted, the cap raised, or a restart.
const startWaiting = () => {
  if (reconciling) return
  reconciling = true
  queueMicrotask(() => {
    reconciling = false
    const { threads } = useWorkspace.getState()
    const max = useSettings.getState().subThreadsMax
    const parents = new Set(threads.flatMap((thread) => (thread.parent?.waiting ? [thread.parent.threadId] : [])))
    for (const parentId of parents) {
      const children = childrenOf(threads, parentId)
      for (const child of children) {
        if (child.parent?.waiting && (child.turnStartedAt !== null || child.queue.length === 0)) clearWaiting(child.id)
      }
      for (const child of toStart(children, max)) {
        clearWaiting(child.id)
        startQueued(child.id)
      }
    }
  })
}

const clearWaiting = (threadId: string) =>
  useWorkspace.getState().changeThread(threadId, (thread) => {
    if (!thread.parent) return thread
    const { waiting: _done, ...parent } = thread.parent
    return { ...thread, parent }
  })

export const watchOrchestration = () => {
  onTurnEnd(handleTurnEnd)
  ipc
    .threadsAttach((call) => void handleCall(call))
    .catch((error: unknown) => console.error('Thread tools attach failed', error))
  startWaiting()
  const unsubscribe = useWorkspace.subscribe((state, previous) => {
    if (state.threads !== previous.threads) startWaiting()
  })
  const unsubscribeSettings = useSettings.subscribe((state, previous) => {
    if (state.subThreadsMax !== previous.subThreadsMax) startWaiting()
  })
  return () => {
    unsubscribe()
    unsubscribeSettings()
  }
}

export const setWakeOnResults = (threadId: string, on: boolean) =>
  useWorkspace
    .getState()
    .changeThread(threadId, ({ wakeOnResults: _old, ...thread }) => (on ? thread : { ...thread, wakeOnResults: false }))

export const mergeIntoParent = async (threadId: string) => {
  const sub = findThread(threadId)
  const parent = sub?.parent ? findThread(sub.parent.threadId) : undefined
  const path = sub?.worktree?.path
  if (!sub || !parent || !path) return
  if (isRunning(sub) || isRunning(parent)) {
    toast.error(t`Stop the agents first`, { description: t`Both the sub-thread and its parent must be idle to merge.` })
    return
  }
  const root = threadRootIn(useWorkspace.getState().projects, parent)
  if (!root) return
  try {
    const { files } = await ipc.worktreeMergeIntoParent(root, path, sub.id)
    const title = parent.title
    toast.success(t`Merged into “${title}”`, {
      description: plural(files, {
        one: '# changed file is now an uncommitted change in the parent’s folder.',
        other: '# changed files are now uncommitted changes in the parent’s folder.'
      })
    })
  } catch (error) {
    toast.error(t`Could not merge into the parent`, {
      description: error instanceof Error ? error.message : String(error)
    })
  }
}
