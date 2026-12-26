import { plural, t } from '@lingui/core/macro'
import { useShallow } from 'zustand/react/shallow'
import { toast } from 'sonner'
import { mayUseItem } from '@/features/bots/board'
import {
  askerName,
  isFromOutside,
  isLimited,
  isSameAsker,
  lowerAccess,
  readsRefusal,
  strictest,
  worksFor,
  worksForOf
} from '@/features/bots/caps'
import { isLook } from '@/features/bots/chats'
import { findItem, linkWorker } from '@/features/bots/items'
import { useBots } from '@/features/bots/store'
import { pickBotProject } from '@/features/bots/views'
import { READ_ONLY_AGENTS } from '@/features/jobs/constants'
import { canBeReadOnly } from '@/features/jobs/helpers'
import { isReadOnlyJob } from '@/features/jobs/store'
import { useMemory } from '@/features/memory/store'
import { accessSaved, memoryRequestFor } from '@/features/memory/utils'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { isSignedIn, providerLabel } from '@/features/models/utils'
import { useSettings } from '@/features/settings/store'
import { useSplits } from '@/features/splits/store'
import { accountLabel } from '@/features/threads/fallback'
import { useApprovals, useQuestions } from '@/features/threads/store'
import type { PendingApproval } from '@/features/threads/types'
import {
  cancelLimitResume,
  closeSession,
  deleteThread,
  editHandoff,
  isRunning,
  notifyNeedsInput,
  onRedeliver,
  onTurnEnd,
  onTurnStart,
  sendPrompt,
  startQueued,
  stopTurn,
  threadChoice,
  threadRootIn,
  wakeThread
} from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type {
  ChatItem,
  ProjectId,
  Prompt,
  PromptRequest,
  Thread,
  ThreadAnswer,
  ThreadHandoffItem,
  ThreadParent,
  ThreadQuestionItem,
  ThreadReport,
  ThreadResultItem,
  TurnStatus,
  WorksFor
} from '@/features/workspace/types'
import { setThreadArchived, titleFromPrompt } from '@/features/workspace/utils'
import { worktreeSlug } from '@/features/worktrees/names'
import { removalOf } from '@/features/worktrees/removal'
import { settleKeepingWorktree } from '@/features/worktrees/settled'
import { checkUsage } from '@/features/worktrees/unused'
import {
  defaultBase,
  effectiveWorkspace,
  newThreadWorktree,
  projectBranches,
  restoreWorktree
} from '@/features/worktrees/utils'
import { ipc } from '@/lib/ipc'
import type {
  AgentKind,
  AutomationToolName,
  BotToolName,
  CoordinatorApprovalQuery,
  JobToolName,
  ReportStatus,
  SubThreadPlanRequest,
  ThreadToolCall,
  ThreadToolReply
} from '@/lib/ipc'
import { answerOfApproval, recordAnswer, requestKey } from './answers'
import {
  CLOSED_ANSWER,
  askRefusal,
  askableIn,
  pickAsked,
  questionEndsAt,
  questionPrompt,
  questionsAsked,
  unknownProject
} from './ask'
import {
  ANSWER_WAIT_MS,
  BLOCKED_DELAY_MS,
  CREATE_TIMEOUT_MS,
  DEFAULT_WAIT_SECONDS,
  MAX_OPTIONS,
  MAX_PROJECT_THREADS,
  MAX_PROMPT_CHARS,
  MAX_QUESTIONS,
  MAX_TITLE_CHARS,
  MAX_WAIT_SECONDS,
  QUESTION_MINUTES
} from './constants'
import {
  closeQuestions,
  handoffPrompt,
  heldReport,
  markSent,
  markUnsent,
  mayCarry,
  pendingDelivery,
  phaseContext,
  requesterOf,
  resultIdsOf,
  settleQuestion,
  wasRead,
  withPending
} from './delivery'
import { autoCloseAt, liveChildren, nextSteps, orphanedNow, slotsTaken, withDescendants } from './lifecycle'
import { onceLedger } from './once'
import { dependencyState, needKey, needsAnswer, stateText, threadLine, workerState } from './states'
import type { OpenRequests, WorkerState } from './states'
import { useAutoClose, useParentRemoval } from './store'
import type { ParentRemoval } from './store'
import {
  asData,
  childrenOf,
  clip,
  finalReply,
  isActive,
  isBusy,
  lastMessages,
  latestUserPrompt,
  projectPeers,
  readCount,
  wakePrompt
} from './views'

type Json = Record<string, unknown>

class Refusal extends Error {}

const refuse = (text: string): never => {
  throw new Refusal(text)
}

const ok = (text: string): ThreadToolReply => ({ text, isError: false })

const threadsNow = () => useWorkspace.getState().threads

const findThread = (threadId: string) => threadsNow().find((thread) => thread.id === threadId)

const change = (threadId: string, update: (thread: Thread) => Thread) =>
  useWorkspace.getState().changeThread(threadId, update)

const changeItems = (threadId: string, update: (items: Array<ChatItem>) => Array<ChatItem>) =>
  change(threadId, (thread) => ({ ...thread, items: update(thread.items) }))

const addNotice = (threadId: string, text: string) =>
  changeItems(threadId, (items) => [...items, { id: newId(), kind: 'notice', tone: 'info', text }])

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const argsOf = (raw: unknown): Json =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Json) : {}

const stringArg = (args: Json, key: string) => {
  const value = args[key]
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

const textArg = (args: Json, tool: string, key: string) => {
  const value = stringArg(args, key) ?? refuse(`${tool} needs ${key}.`)
  if (value.length > MAX_PROMPT_CHARS) refuse(`${key} is longer than ${MAX_PROMPT_CHARS} characters.`)
  return value
}

const stringsArg = (args: Json, key: string) => {
  const value = args[key]
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

const titleOf = (text: string) => clip(text, MAX_TITLE_CHARS).split('\n')[0] ?? ''

const accountOf = (thread: Thread) => {
  const choice = threadChoice(thread)
  const instance = useProviders.getState().instances.find((candidate) => candidate.id === choice.instanceId)
  return instance ? accountLabel(instance.displayName, providerLabel(instance.kind)) : providerLabel(thread.agent)
}

const requestsOf = (threadId: string): OpenRequests => {
  const [input] = useQuestions.getState().byThread[threadId] ?? []
  return {
    approval: useApprovals.getState().byThread[threadId]?.[0],
    input: input ? (input.questions[0]?.question ?? '') : undefined
  }
}

const hasOpenRequest = (threadId: string) => {
  const { approval, input } = requestsOf(threadId)
  return approval !== undefined || input !== undefined
}

const stateOf = (thread: Thread): WorkerState => workerState(thread, threadsNow(), requestsOf(thread.id), Date.now())

const lineOf = (thread: Thread, role: 'parent' | 'sub-thread') =>
  threadLine({ thread, account: accountOf(thread), role, state: stateOf(thread) })

// A bot's chat holds what other people asked too, so a turn for one of them sees only what was started for them.
const isHidden = (caller: Thread, target: Thread) => {
  const turn = worksFor(caller)
  return isFromOutside(turn) && !isSameAsker(turn, worksFor(target))
}

// A thread may reach its own sub-threads, and its parent when it is one; never the user's other threads.
const reachable = (caller: Thread, targetId: string) => {
  const target = findThread(targetId)
  if (!target || (target.parent?.threadId === caller.id && isHidden(caller, target)))
    return refuse(`No thread ${targetId}. thread_list shows the threads you can reach.`)
  if (target.parent?.threadId === caller.id || caller.parent?.threadId === target.id) return target
  return refuse(
    `Thread ${targetId} is not one of your sub-threads or your parent. thread_list shows the ones you can reach.`
  )
}

const readable = (caller: Thread, targetId: string) => {
  const target = reachable(caller, targetId)
  // The chat above holds the owner's own messages.
  if (caller.parent?.threadId === target.id && isFromOutside(worksFor(caller)))
    return refuse('That chat is private. You can send it a message, but not read it.')
  return target
}

const ownSubThread = (caller: Thread, args: Json, tool: string) => {
  const target = reachable(caller, textArg(args, tool, 'threadId'))
  return target.parent?.threadId === caller.id ? target : refuse(`Thread ${target.id} is not one of your sub-threads.`)
}

const parentOf = (caller: Thread, tool: string) =>
  (caller.parent && findThread(caller.parent.threadId)) ??
  refuse(`${tool} is only for a sub-thread, and this thread has no parent thread. Tell the user instead.`)

const parentFolder = (parent: Thread) => {
  const root = threadRootIn(useWorkspace.getState().projects, parent)
  return root ?? refuse('This thread has no folder on this computer, so it cannot start sub-threads.')
}

const dependenciesOf = (parent: Thread, ids: ReadonlyArray<string>): SubThreadPlanRequest['dependsOn'] =>
  ids.map((id) => {
    const thread = findThread(id)
    return {
      threadId: id,
      title: thread?.title ?? id,
      own: thread?.parent?.threadId === parent.id,
      state: dependencyState(thread, threadsNow(), Date.now())
    }
  })

const planRequest = (
  parent: Thread,
  args: Json,
  workspace: ThreadParent['workspace'],
  turn: WorksFor
): SubThreadPlanRequest => {
  const { instances, statuses, usage } = useProviders.getState()
  const { subThreadsMax, subThreadDepth, subThreadsOtherProviders } = useSettings.getState()
  const choice = threadChoice(parent)
  const kind = instances.find((instance) => instance.id === choice.instanceId)?.kind ?? parent.agent
  return {
    parentInstanceId: choice.instanceId,
    parentKind: kind,
    parentAccess: turn.request ? lowerAccess(choice.access, turn.request.access) : choice.access,
    parentDepth: parent.parent?.depth ?? 0,
    running: slotsTaken(childrenOf(threadsNow(), parent.id)),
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
    dependsOn: dependenciesOf(parent, [...new Set(stringsArg(args, 'dependsOn'))]),
    now: Date.now()
  }
}

const REPORT_LINE =
  'Your final reply is posted back to the parent. Before you end, call thread_report with completed, failed or blocked; use thread_ask if you cannot go on without a decision.'

const subThreadPrompt = (prompt: string, parent: Thread, workspace: ThreadParent['workspace'], readOnly: boolean) => {
  const where =
    workspace === 'own'
      ? 'You work in your own git worktree, which starts from the parent thread’s files.'
      : readOnly
        ? 'You work in the parent thread’s folder with read-only access: read and report, do not edit files.'
        : 'You work in the parent thread’s folder, which the parent may be editing too.'
  return `[Sub-thread of "${parent.title}" (${parent.id}). ${where} ${REPORT_LINE}]\n\n${prompt}`
}

type Placement = Partial<Pick<Thread, 'worktree' | 'cwd' | 'projectId' | 'bot'>>

// A bot's chat works in its home folder, so its workers start from one of the bot's projects instead: a new
// worktree from the project's checked-out branch, made on the worker's first send, or the project folder itself.
// Someone who may ask about one repository must not get another project's code read out to them.
const isProjectOf = async (root: string, repo: string) => {
  const repos = await ipc.prRepos(root).catch(() => [])
  return repos.some((known) => known.toLowerCase() === repo.toLowerCase())
}

const botWorkerPlacement = async (
  caller: Thread,
  args: Json,
  workspace: ThreadParent['workspace'],
  title: string,
  turn: WorksFor,
  isOwnersProject: boolean
): Promise<{ placement: Placement; where: string }> => {
  const botId = caller.bot?.botId ?? ''
  const bot = useBots.getState().bots.find((candidate) => candidate.id === botId) ?? refuse('This bot was deleted.')
  const picked = pickBotProject(bot, useWorkspace.getState().projects, stringArg(args, 'project'))
  if ('refusal' in picked) return refuse(picked.refusal)
  const { project } = picked
  const isFromService = turn.request?.personId !== undefined
  if (!isOwnersProject && isFromService)
    return refuse(
      `This request did not come from a repository, so only the owner can start work in ${project.name} from a chat. The owner can let the trigger work in a worktree of it instead.`
    )
  const repo = isOwnersProject || !isLimited(turn) ? null : (turn.request?.reference?.split('#')[0] ?? '')
  if (repo !== null && !(await isProjectOf(project.path, repo)))
    return refuse(
      `${project.name} is not the repository this request came from, and what you answer is public. Only the owner can start work there.`
    )
  const link: Placement['bot'] = {
    botId,
    role: 'worker',
    source: turn.request?.source ?? 'chat',
    requester: turn.request ? askerName(turn.request) : null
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

type NewThread = Pick<Thread, 'projectId' | 'title' | 'agent' | 'choice'> & Partial<Thread>

const newThread = (fields: NewThread): Thread => {
  const now = Date.now()
  return {
    id: newId(),
    scratchPath: null,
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
    queue: [],
    unread: false,
    items: [],
    subThreads: [],
    ...fields
  }
}

// What one thread starts while working for someone else keeps that person and their cap, however deep it goes.
const agentRefusing = (botId: string | undefined, kind: AgentKind) =>
  readsRefusal(
    useBots.getState().bots.find((bot) => bot.id === botId),
    useProviders.getState().kinds.find((info) => info.kind === kind)
  )

const spawnSubThread = async (caller: Thread, args: Json, turn: WorksFor, isOwnersProject = false): Promise<Thread> => {
  const prompt = textArg(args, 'thread_create', 'prompt')
  const rawWorkspace = args.workspace ?? 'own'
  if (rawWorkspace !== 'own' && rawWorkspace !== 'shared') refuse('workspace must be "own" or "shared".')
  const workspace = rawWorkspace === 'shared' ? 'shared' : 'own'
  const isBotChat = caller.bot?.role === 'chat'
  const itemId = isBotChat ? stringArg(args, 'itemId') : null
  const item = itemId === null ? undefined : findItem(caller.bot?.botId ?? '', itemId)
  if (itemId !== null && (!item || !mayUseItem(turn, item)))
    return refuse(`Your board has no item ${itemId}. bot_item_list shows them.`)
  const folder = isBotChat ? null : parentFolder(caller)
  const id = newId()
  const title = titleOf(stringArg(args, 'title') ?? titleFromPrompt(prompt))
  const botWorker = isBotChat ? await botWorkerPlacement(caller, args, workspace, title, turn, isOwnersProject) : null
  const plan = await ipc.threadsPlan(planRequest(caller, args, workspace, turn))
  if (plan.type === 'refused') return refuse(plan.reason)
  const agent = isLimited(turn) ? agentRefusing(caller.bot?.botId, plan.kind) : null
  if (agent !== null)
    return refuse(
      `${agent} can read any file on this Mac, so it does not work for people other than the owner. Use Claude Code or Codex.`
    )

  const choice: ModelChoice = {
    instanceId: plan.instanceId,
    model: null,
    effort: null,
    fast: false,
    ultracode: false,
    access: plan.access
  }
  let placement: Placement = botWorker?.placement ?? (folder === null ? {} : { cwd: folder })
  if (workspace === 'own' && folder !== null) {
    const { worktreeBranchPrefix, worktreeLocation } = useSettings.getState()
    const branch = `${worktreeBranchPrefix.trim()}${worktreeSlug(title, id)}`
    const made = await ipc
      .worktreeFromParent(folder, caller.projectId ?? 'scratch', id, branch, {
        location: worktreeLocation.trim() === '' ? null : worktreeLocation,
        leavesPrivate: isLimited(turn)
      })
      .catch((error: unknown) => refuse(errorText(error)))
    const { base, path, root, start } = made
    placement = { worktree: { base, branch: made.branch, path, root, start } }
  }
  if (!findThread(caller.id)) return refuse('This thread was deleted.')
  if (caller.bot?.role === 'worker') {
    const { source, requester } = turn.request
      ? { source: turn.request.source, requester: askerName(turn.request) }
      : caller.bot
    placement = { ...placement, bot: { botId: caller.bot.botId, role: 'worker', source, requester } }
  }
  const readOnly = plan.access === 'supervised' && workspace === 'shared'
  const text = botWorker
    ? workerPrompt(prompt, caller, botWorker.where, readOnly)
    : subThreadPrompt(prompt, caller, workspace, readOnly)
  const requestId = stringArg(args, 'requestId')
  const dependsOn = [...new Set(stringsArg(args, 'dependsOn'))]
  const thread = newThread({
    id,
    projectId: caller.projectId,
    title,
    agent: plan.kind,
    choice,
    queue: [
      {
        id: newId(),
        text,
        images: [],
        from: { kind: 'task', threadId: caller.id, title: caller.title },
        ...turn
      }
    ],
    parent: {
      threadId: caller.id,
      depth: plan.depth,
      workspace,
      reason: plan.reason,
      waiting: true,
      ...(dependsOn.length > 0 && { dependsOn }),
      ...(requestId !== null && { requestId })
    },
    ...placement
  })
  useWorkspace.getState().addThread(thread)
  if (placement.worktree?.root) void checkUsage(placement.worktree.root)
  if (caller.bot?.role === 'chat') linkWorker(caller.bot.botId, id, { itemId, title, asker: turn })
  // The slots are counted again here: another sub-thread may have started while the worktree was made.
  takeNextSteps()
  return findThread(id) ?? thread
}

const startText = (thread: Thread) => {
  if (!thread.parent?.waiting) return 'It is working now.'
  const state = stateOf(thread)
  return state.kind === 'dependencies'
    ? `It is ${stateText(state)}, and starts by itself once that completed.`
    : `It waits for a free slot: at most ${useSettings.getState().subThreadsMax} sub-threads run at once per thread.`
}

const createdText = (thread: Thread) =>
  `${thread.id} "${thread.title}" on ${accountOf(thread)}, workspace ${thread.parent?.workspace ?? 'own'}, access ${threadChoice(thread).access}. ${startText(thread)} Its final reply is posted back to you when it finishes a turn; thread_wait blocks for it if you must.`

const creating = onceLedger<ThreadToolReply>(CREATE_TIMEOUT_MS)

const createKey = (callerId: string, args: Json) => {
  const requestId = stringArg(args, 'requestId')
  return requestId === null ? `${callerId}/${JSON.stringify(args)}` : `${callerId}#${requestId}`
}

const createSubThread = (caller: Thread, args: Json) => {
  const requestId = stringArg(args, 'requestId')
  return creating.run(createKey(caller.id, args), requestId !== null, Date.now(), async () => {
    const made =
      requestId === null
        ? undefined
        : childrenOf(threadsNow(), caller.id).find((child) => child.parent?.requestId === requestId)
    if (made) return ok(`That request was already done: sub-thread ${createdText(made)}`)
    try {
      return ok(`Created sub-thread ${createdText(await spawnSubThread(caller, args, worksFor(caller)))}`)
    } catch (error) {
      return failure(error)
    }
  })
}

const failure = (error: unknown): ThreadToolReply => ({
  text: error instanceof Refusal ? error.message : `Mood Code could not do that: ${String(error)}`,
  isError: true
})

const askableProjects = (caller: Thread) => {
  const { disabledProjects, privateProjects } = useMemory.getState()
  const bot = caller.bot && useBots.getState().bots.find((candidate) => candidate.id === caller.bot?.botId)
  return askableIn(useWorkspace.getState().projects, {
    closed: new Set([...disabledProjects, ...privateProjects]),
    only: caller.bot ? new Set(bot?.projects.map(({ id }) => id)) : null
  })
}

// The agent of the asking thread when it can be kept from writing, or else one that can, if the user allows others.
const planQuestion = async (caller: Thread, turn: WorksFor) => {
  const request = planRequest(caller, {}, 'shared', turn)
  if (canBeReadOnly(request.parentKind)) {
    const plan = await ipc.threadsPlan(request)
    return plan.type === 'refused' ? refuse(plan.reason) : plan
  }
  let reason = ''
  for (const hint of READ_ONLY_AGENTS) {
    const plan = await ipc.threadsPlan({ ...request, hint })
    if (plan.type !== 'refused') return plan
    reason ||= plan.reason
  }
  return refuse(
    `${providerLabel(request.parentKind)} cannot be kept from writing, so another agent has to answer. ${reason}`
  )
}

// Projects that Rust found closed. It compares the folders on the disk, so only it sees a closed project inside one.
const closedByRust = new Set<ProjectId>()

const isClosedTo = (asker: Thread, projectId: ProjectId) =>
  closedByRust.has(projectId) ||
  !useMemory.getState().enabled ||
  !askableProjects(asker).some(({ id, archived }) => id === projectId && archived !== true)

// Goes up with every change of the switches or the projects.
let accessChanges = 0

const checkOpenTo = async (asker: Thread, projectId: ProjectId): Promise<boolean> => {
  if (isClosedTo(asker, projectId) && !closedByRust.has(projectId)) return false
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === projectId)
  if (!project) return false
  const before = accessChanges
  const answer = (await accessSaved()) ? await ipc.memoryCheckAsked(project.path).catch(() => null) : null
  // The answer may be from before a project was closed.
  if (before !== accessChanges) return checkOpenTo(asker, projectId)
  if (answer?.type === 'open') closedByRust.delete(projectId)
  else closedByRust.add(projectId)
  return !isClosedTo(asker, projectId)
}

const closedText = (title: string, threadId: string) => `Sub-thread "${title}" (${threadId}): ${CLOSED_ANSWER}`

// Leaves out the answers on their way to a thread whose project closed since.
const withholdAnswers = (askerId: string) => {
  const asker = findThread(askerId)
  const isHeld = (item: ChatItem): item is ThreadResultItem =>
    item.kind === 'threadResult' &&
    !item.delivered &&
    item.asks !== undefined &&
    asker !== undefined &&
    isClosedTo(asker, item.asks.projectId)
  if (!asker?.items.some(isHeld)) return
  changeItems(askerId, (items) =>
    items.map((item) => {
      if (!isHeld(item)) return item
      const { asks: _closed, ...result } = item
      return { ...result, status: 'failed', text: closedText(item.title, item.threadId) }
    })
  )
}

const failQuestion = (thread: Thread, summary: string) => {
  change(thread.id, (current) => ({ ...current, report: { status: 'failed', summary } }))
  stopWithDescendants(thread.id, false)
}

const closeIfNeeded = async (sub: Thread, asker: Thread, projectId: ProjectId) => {
  if (await checkOpenTo(asker, projectId)) return
  withholdAnswers(asker.id)
  const now = findThread(sub.id)
  if (now && isActive(now) && !now.report) failQuestion(now, CLOSED_ANSWER)
}

// Runs when a switch of the memory or the list of projects changed.
const recheckQuestions = () => {
  accessChanges += 1
  for (const sub of threadsNow()) {
    const asker = sub.asks && sub.parent && findThread(sub.parent.threadId)
    if (!sub.asks || !asker) continue
    const isOnItsWay = asker.items.some(
      (item) => item.kind === 'threadResult' && item.threadId === sub.id && !item.delivered && item.asks
    )
    if (isActive(sub) || isOnItsWay) void closeIfNeeded(sub, asker, sub.asks.projectId)
  }
}

let questionTimer: ReturnType<typeof setTimeout> | undefined

const stopSlowQuestions = () => {
  const now = Date.now()
  let next = Infinity
  for (const thread of threadsNow()) {
    const endsAt = questionEndsAt(thread)
    if (endsAt === null) continue
    if (endsAt > now) {
      next = Math.min(next, endsAt)
      continue
    }
    const { title } = thread
    const minutes = QUESTION_MINUTES
    const line = t`Stopped “${title}”, because a question to another project may take ${minutes} minutes at most`
    addNotice(thread.id, line)
    if (thread.parent) addNotice(thread.parent.threadId, line)
    failQuestion(
      thread,
      `This question took longer than ${minutes} minutes, so it was stopped. Go on with what you know, or ask for something smaller.`
    )
  }
  clearTimeout(questionTimer)
  if (Number.isFinite(next)) questionTimer = setTimeout(stopSlowQuestions, next - now + 50)
}

// Thread → the count its owner was already told about.
const toldLimits = new Map<string, number>()

const refuseOverLimit = (caller: Thread) => {
  const { count, since } = questionsAsked(caller, threadsNow())
  if (count < MAX_QUESTIONS) return
  if (toldLimits.get(caller.id) !== since) {
    toldLimits.set(caller.id, since)
    const most = MAX_QUESTIONS
    addNotice(caller.id, t`The agents asked other projects ${most} questions for this prompt, which is the limit`)
  }
  refuse(
    `One prompt of the user may lead to ${MAX_QUESTIONS} questions to other projects, and they are used up. Go on with what you know, or tell the user what is missing.`
  )
}

const spawnQuestion = async (caller: Thread, args: Json) => {
  const question = textArg(args, 'project_ask', 'question')
  const wanted = textArg(args, 'project_ask', 'project')
  const denied = askRefusal(caller, threadsNow())
  if (denied !== null) return refuse(denied)
  if (memoryRequestFor(caller) === null)
    return refuse('Memory is off in this thread, so it cannot ask other projects. Go on without it.')
  refuseOverLimit(caller)
  const projects = askableProjects(caller)
  const folders = await ipc.memoryProjectFolders(projects.map(({ path }) => path))
  const picked = pickAsked(projects, folders, wanted)
  if ('refusal' in picked) return refuse(picked.refusal)
  const { project } = picked
  if (project.id === caller.projectId)
    return refuse(`This thread already works in ${project.name}. Read its files yourself.`)
  if (!(await accessSaved())) return refuse('Mood Code could not check that project just now. Try again in a moment.')
  const asked = await ipc.memoryCheckAsked(project.path)
  if (asked.type === 'unknown') return refuse(unknownProject(wanted))
  if (asked.type === 'refused') return refuse(`${asked.reason}.`)
  closedByRust.delete(project.id)
  const turn = worksFor(caller)
  const plan = await planQuestion(caller, turn)
  const id = newId()
  const scratchPath = await ipc.scratchDir(id)
  if (!findThread(caller.id)) return refuse('This thread was deleted.')
  // Others may have been asked, and the project closed, since the checks above.
  refuseOverLimit(caller)
  if (isClosedTo(caller, project.id)) return refuse(unknownProject(wanted))
  const thread = newThread({
    id,
    projectId: null,
    scratchPath,
    title: titleOf(titleFromPrompt(question)),
    agent: plan.kind,
    choice: {
      instanceId: plan.instanceId,
      model: null,
      effort: null,
      fast: false,
      ultracode: false,
      access: 'supervised'
    },
    extraDirs: [project.path],
    asks: { projectId: project.id },
    queue: [
      {
        id: newId(),
        text: questionPrompt({ caller, project, folder: folders[project.path], question }),
        images: [],
        from: { kind: 'task', threadId: caller.id, title: caller.title },
        ...turn
      }
    ],
    parent: { threadId: caller.id, depth: plan.depth, workspace: 'shared', reason: plan.reason, waiting: true }
  })
  useWorkspace.getState().addThread(thread)
  takeNextSteps()
  return findThread(id) ?? thread
}

const askProject = (caller: Thread, args: Json) =>
  creating.run(createKey(caller.id, args), false, Date.now(), async () => {
    try {
      return ok(`Created sub-thread ${createdText(await spawnQuestion(caller, args))}`)
    } catch (error) {
      return failure(error)
    }
  })

// A trigger's worker: a sub-thread of the bot's chat, as if the chat had called thread_create. Throws the refusal text.
export const startBotWorker = async (
  chat: Thread,
  task: { prompt: string; title: string; project: string; workspace: ThreadParent['workspace'] },
  request: PromptRequest
) => (await spawnSubThread(chat, task, { request }, true)).id

const neverStarted = (thread: Thread) => thread.turnStartedAt === null && thread.items.length === 0

const sendToThread = async (caller: Thread, args: Json) => {
  const { id } = reachable(caller, textArg(args, 'thread_send', 'threadId'))
  const message = textArg(args, 'thread_send', 'message')
  const { asks } = findThread(id) ?? {}
  if (asks) {
    if (!(await checkOpenTo(caller, asks.projectId))) return refuse(CLOSED_ANSWER)
    refuseOverLimit(caller)
  }
  const target = reachable(caller, id)
  const prompt: Prompt = {
    text: `[Message from thread "${caller.title}" (${caller.id})]\n\n${message}`,
    images: [],
    from: { kind: 'message', threadId: caller.id, title: caller.title },
    ...worksFor(caller)
  }
  if (target.parent && neverStarted(target) && target.queue.length > 0) {
    change(target.id, (thread) => {
      if (!thread.parent) return thread
      const queue = [...thread.queue, { id: newId(), ...prompt }]
      if (thread.parent.waiting) return { ...thread, queue }
      const { blockedBy: _blocked, dependsOn: _phases, ...parent } = thread.parent
      return { ...thread, queue, lastTurnStatus: null, parent: { ...parent, waiting: true } }
    })
    takeNextSteps()
    const started = findThread(target.id) ?? target
    return ok(`Sent: ${target.id} gets it after its task. ${startText(started)}`)
  }
  const busy = isRunning(target)
  sendPrompt(target.id, prompt)
  return ok(
    busy
      ? `Queued: ${target.id} is working and gets it when its turn ends.`
      : `Sent: ${target.id} is working on it now.`
  )
}

const coordinatorOf = (parent: Thread, sub: Thread): CoordinatorApprovalQuery['coordinator'] => ({
  enabled: useSettings.getState().coordinatorsApprove,
  requester: requesterOf(sub) ?? requesterOf(parent)
})

const approvalText = async (parent: Thread, sub: Thread, request: PendingApproval) => {
  const { requestId } = request
  const view = await ipc.threadsApproval({
    parentId: parent.id,
    threadId: sub.id,
    requestId,
    coordinator: coordinatorOf(parent, sub)
  })
  if (!view) return null
  const { exact, refusal } = view
  const head = `Sub-thread "${sub.title}" (${sub.id}) needs approval for ${request.tool}.`
  const what = `${exact === null ? 'What it shows, shortened' : 'Exactly what it would do'}:\n${asData(exact ?? request.detail)}`
  const how =
    refusal === null
      ? `Answer with thread_approve, threadId ${sub.id}, requestId ${requestId}, and a reason.`
      : `${refusal} (requestId ${requestId})`
  return { text: `${head} ${what}\n\n${how}`, isAllowed: refusal === null }
}

const questionOf = (parent: Thread, questionId: string) =>
  parent.items.find((item): item is ThreadQuestionItem => item.kind === 'threadQuestion' && item.id === questionId)

// The whole question or command behind a state line, which is shortened.
const needText = async (parent: Thread, sub: Thread, state: WorkerState) => {
  if (state.kind === 'approval') {
    const [request] = useApprovals.getState().byThread[sub.id] ?? []
    if (!request) return ''
    announced.add(requestKey(sub.id, request.requestId))
    const text = await approvalText(parent, sub, request).catch(() => null)
    return text ? `\n${text.text}` : ''
  }
  if (state.kind === 'asked') {
    const question = questionOf(parent, state.questionId)
    if (!question) return ''
    changeItems(parent.id, (items) => markSent(items, new Set([question.id]), Date.now()))
    const options = question.options.map((option) => `\n- ${option}`).join('')
    return `\n${asData(`${question.question}${options}`)}\nAnswer with thread_reply, questionId ${question.id}.`
  }
  return state.kind === 'input' ? '\nOnly the user can answer this one.' : ''
}

const markResultsSent = (parentId: string, threadIds: ReadonlySet<string>) =>
  changeItems(parentId, (items) => markSent(items, new Set(resultIdsOf(items, threadIds)), Date.now()))

const readThread = async (caller: Thread, args: Json) => {
  const { id, asks } = readable(caller, textArg(args, 'thread_read', 'threadId'))
  if (asks && !(await checkOpenTo(caller, asks.projectId))) return refuse(CLOSED_ANSWER)
  const target = readable(caller, id)
  const isSub = target.parent?.threadId === caller.id
  if (isSub) markResultsSent(caller.id, new Set([target.id]))
  const messages = lastMessages(target.items, readCount(args.messages))
  const body = messages.length === 0 ? 'No messages yet.' : asData(messages.join('\n\n'))
  const need = isSub ? await needText(caller, target, stateOf(target)) : ''
  return ok(`${lineOf(target, isSub ? 'sub-thread' : 'parent')}${need}\n\n${body}`)
}

const listProjectThreads = async (caller: Thread) => {
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === caller.projectId)
  if (!project) return refuse('This thread belongs to no project, so there are no other threads to list.')
  refuseForOthers(caller, 'thread_list with scope project')
  const peers = projectPeers(threadsNow(), caller).slice(0, MAX_PROJECT_THREADS)
  if (peers.length === 0) return ok(`${project.name} has no other threads.`)
  const current = await ipc
    .gitBranches(project.path)
    .then((branches) => branches.current)
    .catch(() => null)
  const lines = peers.map((thread) => {
    const branch = thread.worktree?.branch ?? current ?? 'no branch'
    return `- ${thread.id} "${thread.title}": ${stateText(stateOf(thread))}, branch ${branch}, on ${accountOf(thread)}`
  })
  return ok(`Other threads in ${project.name}. thread_handoff can give work to one of them.\n${lines.join('\n')}`)
}

const listThreads = (caller: Thread, args: Json) => {
  if (args.scope === 'project') return listProjectThreads(caller)
  const lines = childrenOf(threadsNow(), caller.id)
    .filter((thread) => !isHidden(caller, thread))
    .map((thread) => lineOf(thread, 'sub-thread'))
  const parent = caller.parent ? findThread(caller.parent.threadId) : undefined
  if (parent && !isFromOutside(worksFor(caller))) lines.unshift(lineOf(parent, 'parent'))
  return ok(lines.length === 0 ? 'You have no sub-threads yet. thread_create starts one.' : lines.join('\n'))
}

type Waiter = { callerId: string; ids: ReadonlySet<string>; settle: () => void; abandon: () => void }

const waiters = new Set<Waiter>()

const settleWaiters = () => {
  for (const waiter of [...waiters]) waiter.settle()
}

// The turn that called thread_wait is over, so nobody reads its answer: results go to the parent in the usual way.
const abandonWaiters = (callerId: string) => {
  for (const waiter of [...waiters]) if (waiter.callerId === callerId) waiter.abandon()
}

const isAwaited = (threadId: string) => [...waiters].some((waiter) => waiter.ids.has(threadId))

// A request a wait already returned: with only the user able to answer it, the next wait must not end at once again.
const returnedNeeds = new Map<string, Set<string>>()

const newNeed = (callerId: string, id: string) => {
  const thread = findThread(id)
  if (!thread) return null
  const state = stateOf(thread)
  const key = needsAnswer(state) ? needKey(id, state) : null
  return key !== null && !returnedNeeds.get(callerId)?.has(key) ? key : null
}

const isBusyById = (id: string) => {
  const thread = findThread(id)
  return thread !== undefined && isBusy(thread)
}

const waitForThreads = async (caller: Thread, args: Json) => {
  const asked = stringsArg(args, 'threadIds')
  for (const id of asked) readable(caller, id)
  const ids =
    asked.length > 0
      ? asked
      : childrenOf(threadsNow(), caller.id)
          .filter((child) => isBusy(child) && !isHidden(caller, child))
          .map((child) => child.id)
  if (ids.length === 0) return ok('None of your sub-threads is working.')
  const seconds =
    typeof args.timeoutSeconds === 'number' && Number.isFinite(args.timeoutSeconds)
      ? Math.min(MAX_WAIT_SECONDS, Math.max(1, Math.round(args.timeoutSeconds)))
      : DEFAULT_WAIT_SECONDS
  const isOver = () => ids.every((id) => !isBusyById(id)) || ids.some((id) => newNeed(caller.id, id) !== null)
  if (!isOver()) {
    const isAbandoned = await new Promise<boolean>((resolve) => {
      const finish = (abandoned: boolean) => {
        clearTimeout(timer)
        waiters.delete(waiter)
        resolve(abandoned)
      }
      const timer = setTimeout(() => finish(false), seconds * 1000)
      const waiter: Waiter = {
        callerId: caller.id,
        ids: new Set(ids),
        settle: () => {
          if (isOver()) finish(false)
        },
        abandon: () => finish(true)
      }
      waiters.add(waiter)
    })
    if (isAbandoned) return refuse('The turn that waited has ended.')
  }
  const needs = ids.flatMap((id) => newNeed(caller.id, id) ?? [])
  returnedNeeds.set(caller.id, new Set([...(returnedNeeds.get(caller.id) ?? []), ...needs]))
  const still = ids.filter(isBusyById)
  markResultsSent(caller.id, new Set(ids.filter((id) => !still.includes(id))))
  const parts: Array<string> = []
  for (const id of ids) {
    const thread = findThread(id)
    if (!thread) {
      parts.push(`Sub-thread ${id} was deleted.`)
      continue
    }
    if (thread.asks && !(await checkOpenTo(caller, thread.asks.projectId))) {
      parts.push(`${lineOf(thread, 'sub-thread')}\n${CLOSED_ANSWER}`)
      continue
    }
    const reply = finalReply(thread.items)
    const need = await needText(caller, thread, stateOf(thread))
    parts.push(
      `${lineOf(thread, 'sub-thread')}${need}\n${reply === null ? 'No reply yet.' : asData(clip(reply, 16_000))}`
    )
  }
  const head =
    needs.length > 0
      ? `Returned early: ${needs.length === 1 ? 'one sub-thread needs' : `${needs.length} sub-threads need`} an answer. What only the user can answer is shown to the user already.`
      : still.length > 0
        ? `Timed out after ${seconds} s; still working: ${still.join(', ')}.`
        : 'None of them is working anymore. Check each state: failed, blocked and stopped are not done.'
  return ok(`${head}\n\n${parts.join('\n\n')}`)
}

const REPORT_STATUSES: ReadonlyArray<ReportStatus> = ['completed', 'failed', 'blocked']

const reportToParent = (caller: Thread, args: Json) => {
  parentOf(caller, 'thread_report')
  const status =
    REPORT_STATUSES.find((candidate) => candidate === args.status) ??
    refuse('status must be completed, failed or blocked.')
  const report: ThreadReport = { status, summary: textArg(args, 'thread_report', 'summary') }
  change(caller.id, (thread) => ({ ...thread, report }))
  return ok(`Reported ${status}. It goes to the parent thread with your final reply when this turn ends.`)
}

const answerers = new Map<string, (answer: ThreadAnswer) => void>()

const waitForAnswer = <T>(listeners: Map<string, (value: T) => void>, id: string) =>
  new Promise<T | null>((resolve) => {
    const finish = (value: T | null) => {
      clearTimeout(timer)
      listeners.delete(id)
      resolve(value)
    }
    const timer = setTimeout(() => finish(null), ANSWER_WAIT_MS)
    listeners.set(id, finish)
  })

const answerText = ({ text, by }: ThreadAnswer) =>
  by === 'user' ? `The user answered:\n\n${text}` : `The parent thread’s agent answered, not the user:\n\n${text}`

const askParent = async (caller: Thread, args: Json) => {
  const parent = parentOf(caller, 'thread_ask')
  const item: ThreadQuestionItem = {
    id: newId(),
    kind: 'threadQuestion',
    threadId: caller.id,
    title: caller.title,
    question: textArg(args, 'thread_ask', 'question'),
    options: stringsArg(args, 'options').slice(0, MAX_OPTIONS),
    answer: null,
    delivered: false
  }
  changeItems(parent.id, (items) => [...items, item])
  const answer = waitForAnswer(answerers, item.id)
  if (parent.wakeOnResults === false) void notifyNeedsInput(parent.id, t`A sub-thread has a question for you`)
  settleWaiters()
  deliverPending(parent.id)
  const given = await answer
  if (given) return ok(answerText(given))
  return ok(
    'No answer yet. End your turn now, without a report. The answer arrives as a message and starts you again; do not guess it.'
  )
}

// The first answer counts, whether it came from the card or from the parent's agent.
const giveAnswer = (parentId: string, questionId: string, answer: ThreadAnswer) => {
  const parent = findThread(parentId)
  const settled = parent ? settleQuestion(parent.items, questionId, answer) : ({ kind: 'unknown' } as const)
  if (settled.kind !== 'answered' || !parent) return settled
  changeItems(parentId, () => settled.items)
  const waiting = answerers.get(questionId)
  if (waiting) {
    waiting(answer)
    return settled
  }
  const { threadId, question } = settled.question
  const turn: WorksFor = answer.by === 'agent' ? worksFor(parent) : { by: 'owner' }
  if (findThread(threadId)) {
    sendPrompt(threadId, {
      text: `[Answer to your question “${clip(question, 200)}”]\n\n${answerText(answer)}`,
      images: [],
      from: { kind: 'message', threadId: parent.id, title: parent.title },
      ...turn
    })
  }
  return settled
}

const replyToQuestion = (caller: Thread, args: Json) => {
  const target = ownSubThread(caller, args, 'thread_reply')
  const questionId = textArg(args, 'thread_reply', 'questionId')
  const question = questionOf(caller, questionId)
  if (question && question.threadId !== target.id) refuse(`That question was not asked by ${target.id}.`)
  const settled = giveAnswer(caller.id, questionId, { text: textArg(args, 'thread_reply', 'answer'), by: 'agent' })
  switch (settled.kind) {
    case 'answered':
      return ok(`Answered: ${target.id} goes on with it.`)
    case 'already':
      return refuse(
        `${settled.answer.by === 'user' ? 'The user' : 'You'} already answered this, and the first answer counts: “${settled.answer.text}”`
      )
    case 'closed':
      return refuse(`${target.id} was stopped, so it no longer waits for this answer.`)
    case 'unknown':
      return refuse(`No question ${questionId}. thread_list shows the open ones.`)
  }
}

export const answerThreadQuestion = (parentId: string, questionId: string, text: string) => {
  const settled = giveAnswer(parentId, questionId, { text, by: 'user' })
  if (settled.kind === 'already') toast.info(t`This was already answered: ${settled.answer.text}`)
  else if (settled.kind === 'closed') toast.info(t`The sub-thread stopped, so it no longer waits for this answer`)
}

// Stops whose results start nobody. `knows` is the parent's agent that stopped it itself; a sub-thread stopped along
// with its parent leaves its result for the parent's next turn.
const quietStops = new Map<string, 'knows' | 'later'>()

const cancelWaiting = (threadId: string) =>
  change(threadId, (thread) => {
    if (!thread.parent) return thread
    const { waiting: _gone, ...parent } = thread.parent
    return { ...thread, parent, lastTurnStatus: 'stopped' }
  })

const cancelContinuing = (thread: Thread) => {
  if (thread.limit?.resumeAt != null) cancelLimitResume(thread.id)
  // Editing a hand-off draft stops its countdown and keeps the draft for the user.
  for (const item of thread.items)
    if (item.kind === 'handoff' && item.sendAt !== null) editHandoff(thread.id, item.id, item.text)
  change(thread.id, (current) => ({ ...current, lastTurnStatus: 'stopped' }))
}

const stopWithDescendants = (threadId: string, isQuiet: boolean) => {
  const stopped = withDescendants(threadsNow(), threadId).filter(isActive)
  for (const thread of stopped) {
    const isTop = thread.id === threadId
    if (!isBusy(thread)) {
      cancelContinuing(thread)
      if (isTop && !isQuiet) tellParent(thread, 'was stopped before it could continue', 'failed', true)
      continue
    }
    if (thread.turnStartedAt === null) {
      cancelWaiting(thread.id)
      if (isTop && !isQuiet) tellParent(thread, 'was stopped before it started', 'failed', true)
      continue
    }
    if (isQuiet || !isTop) quietStops.set(thread.id, isTop ? 'knows' : 'later')
    stopTurn(thread.id)
  }
  return stopped.length
}

// Stops a thread with every sub-thread under it and posts no result about it.
export const stopThreadTree = (threadId: string) => void stopWithDescendants(threadId, true)

export const stopSubThread = (threadId: string) => void stopWithDescendants(threadId, false)

const stopFromTool = (caller: Thread, args: Json) => {
  const target = ownSubThread(caller, args, 'thread_stop')
  const count = stopWithDescendants(target.id, true)
  if (count === 0) return ok(`${target.id} was not working: ${stateText(stateOf(target))}.`)
  return ok(
    `Stopped ${target.id}${count > 1 ? ` and ${count - 1} of its own sub-threads` : ''}. Its files stay as they are.`
  )
}

const approveRequest = async (caller: Thread, args: Json) => {
  const target = ownSubThread(caller, args, 'thread_approve')
  const requestId = textArg(args, 'thread_approve', 'requestId')
  const decision =
    args.decision === 'allow' || args.decision === 'deny'
      ? args.decision
      : refuse('decision must be "allow" or "deny".')
  const reason = stringArg(args, 'reason') ?? ''
  const request = useApprovals.getState().byThread[target.id]?.find((pending) => pending.requestId === requestId)
  const verdict = request
    ? await ipc.threadsApprove(
        { parentId: caller.id, threadId: target.id, requestId, coordinator: coordinatorOf(caller, target) },
        decision,
        reason
      )
    : ({ type: 'gone' } as const)
  if (verdict.type === 'refused') return refuse(verdict.reason)
  if (verdict.type === 'gone' || !request) {
    const earlier = answerOfApproval(target.id, requestId)
    const word = earlier?.decision === 'deny' ? 'denied' : 'allowed'
    return refuse(
      earlier
        ? `${earlier.by === 'user' ? 'The user' : 'You'} already ${word} this, and the first answer counts.`
        : `No open request ${requestId} in ${target.id}: its turn ended, or the agent withdrew it.`
    )
  }
  recordAnswer(target.id, requestId, {
    by: 'agent',
    decision: decision === 'allow' ? 'once' : 'deny',
    title: caller.title
  })
  const { title } = caller
  const { tool } = request
  const line =
    decision === 'allow' ? t`Parent thread “${title}” allowed ${tool} once` : t`Parent thread “${title}” denied ${tool}`
  changeItems(target.id, (items) => [
    ...items,
    {
      id: newId(),
      kind: 'notice',
      tone: 'info',
      text: `${line}\n${verdict.exact ?? request.detail}\n${t`Reason: ${reason}`}`
    }
  ])
  return ok(`${decision === 'allow' ? 'Allowed once' : 'Denied'}. ${target.id} goes on.`)
}

const refuseForOthers = (caller: Thread, tool: string) => {
  if (caller.bot?.role === 'chat') refuse(`A bot’s chat cannot use ${tool}. Use thread_create for a worker.`)
  const requester = requesterOf(caller)
  if (requester !== null) refuse(`${requester} asked for this work, not the owner, so ${tool} is not available.`)
}

const handoffAnswerers = new Map<string, (sentTo: { threadId: string } | 'declined') => void>()

const handOff = async (caller: Thread, args: Json) => {
  refuseForOthers(caller, 'thread_handoff')
  const goal = textArg(args, 'thread_handoff', 'goal')
  const targetId = stringArg(args, 'threadId')
  const target =
    targetId === null ? null : projectPeers(threadsNow(), caller).find((candidate) => candidate.id === targetId)
  if (target === undefined)
    return refuse(`${targetId} is not another thread of this project. thread_list with scope project shows them.`)
  const root = threadRootIn(useWorkspace.getState().projects, caller)
  const branch = caller.worktree?.branch
  const item: ThreadHandoffItem = {
    id: newId(),
    kind: 'threadHandoff',
    targetId,
    title: target?.title ?? titleOf(stringArg(args, 'title') ?? goal),
    text: handoffPrompt({
      from: caller.title,
      goal,
      context: textArg(args, 'thread_handoff', 'context'),
      nextSteps: textArg(args, 'thread_handoff', 'nextSteps'),
      where: root === null ? null : branch === undefined ? root : `${root}, on branch ${branch}`
    }),
    status: 'asking',
    sentTo: null
  }
  changeItems(caller.id, (items) => [...items, item])
  const { title } = item
  void notifyNeedsInput(
    caller.id,
    target ? t`Wants to hand off work to “${title}”` : t`Wants to hand off work to a new thread`
  )
  const result = await waitForAnswer(handoffAnswerers, item.id)
  if (result === null)
    return ok('The user has not answered yet. The request stays in this thread, so do not ask again. End your turn.')
  if (result === 'declined') return refuse('The user did not agree to this hand-off. Go on without it, or ask why.')
  return ok(
    `Handed off to thread ${result.threadId} "${title}". It does not report back; tell the user where the work is.`
  )
}

const startHandedOff = async (source: Thread, item: ThreadHandoffItem) => {
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === source.projectId) ?? null
  const branches = project ? await projectBranches(project) : null
  const workspace = effectiveWorkspace(null, project, branches)
  const choice = threadChoice(source)
  const thread = newThread({
    projectId: source.projectId,
    title: item.title,
    agent: source.agent,
    choice,
    ...(workspace.kind === 'worktree' && { worktree: newThreadWorktree(item.title, workspace.base) })
  })
  useWorkspace.getState().addThread(thread)
  return thread.id
}

// The hand-offs being carried out, so a double click does not start two threads.
const handingOff = new Set<string>()

export const answerHandoff = async (threadId: string, itemId: string, isAgreed: boolean) => {
  const source = findThread(threadId)
  const item = source?.items.find(
    (candidate): candidate is ThreadHandoffItem => candidate.kind === 'threadHandoff' && candidate.id === itemId
  )
  if (!source || item?.status !== 'asking' || handingOff.has(itemId)) return
  const settle = (patch: Pick<ThreadHandoffItem, 'status' | 'sentTo'>) =>
    changeItems(threadId, (items) =>
      items.map((candidate) =>
        candidate.kind === 'threadHandoff' && candidate.id === itemId ? { ...candidate, ...patch } : candidate
      )
    )
  if (!isAgreed) {
    settle({ status: 'declined', sentTo: null })
    handoffAnswerers.get(itemId)?.('declined')
    return
  }
  if (item.targetId !== null && !findThread(item.targetId)) {
    toast.error(t`That thread was deleted`, {
      description: t`Decline this hand-off, or ask the agent to pick another.`
    })
    return
  }
  handingOff.add(itemId)
  try {
    const sentTo = item.targetId ?? (await startHandedOff(source, item))
    sendPrompt(sentTo, {
      text: item.text,
      images: [],
      from: { kind: 'handoff', threadId: source.id, title: source.title },
      by: 'owner'
    })
    settle({ status: 'sent', sentTo })
    handoffAnswerers.get(itemId)?.({ threadId: sentTo })
  } catch (error) {
    toast.error(t`Could not start the new thread`, { description: errorText(error) })
  } finally {
    handingOff.delete(itemId)
  }
}

type JobToolHandler = (caller: Thread, tool: JobToolName, args: Json) => ThreadToolReply | Promise<ThreadToolReply>

let jobTools: JobToolHandler | null = null

// Jobs use this file to stop their threads, so they hand their tools in too.
export const onJobTool = (handler: JobToolHandler) => {
  jobTools = handler
}

type BotToolHandler = (caller: Thread, tool: BotToolName, args: Json) => Promise<ThreadToolReply>

let botTools: BotToolHandler | null = null

export const onBotTool = (handler: BotToolHandler) => {
  botTools = handler
}

type AutomationToolHandler = (caller: Thread, tool: AutomationToolName, args: Json) => Promise<ThreadToolReply>

let automationTools: AutomationToolHandler | null = null

// The automations use this file to stop a run's threads, so they hand their tools in instead of being imported.
export const onAutomationTool = (handler: AutomationToolHandler) => {
  automationTools = handler
}

const callAutomationTool = (caller: Thread, tool: AutomationToolName, args: Json) => {
  refuseForOthers(caller, tool)
  return automationTools?.(caller, tool, args) ?? refuse('Automations are not ready yet. Try again in a moment.')
}

// The caller of the check in Settings → Orchestration; mirrors CHECK_THREAD in src-tauri/src/orchestration/mod.rs.
const CHECK_THREAD = 'settings-check'

const HELPER_TOOLS = { review: 'job_review', plan: 'job_plan' } as const

// Mirrors RESEARCH_TOOLS in src-tauri/src/orchestration/tools.rs.
const RESEARCH_TOOLS: ReadonlyArray<string> = ['job_hand_in', 'job_update', 'job_list', 'job_create']

const handleCall = async ({ callId, threadId, tool, args }: ThreadToolCall) => {
  const parsed = argsOf(args)
  const reply = async (): Promise<ThreadToolReply> => {
    if (threadId === CHECK_THREAD) return ok('Mood Code is ready.')
    const caller = findThread(threadId) ?? refuse('This thread was deleted.')
    // Its CLI is offered only its own tool; this holds even when it finds another way to call one.
    if (caller.asks) return refuse('This thread only reads.')
    if (caller.helper && tool !== HELPER_TOOLS[caller.helper.role]) return refuse('This thread only reads.')
    if (isReadOnlyJob(caller.id) && !RESEARCH_TOOLS.includes(tool)) return refuse('This job only reads.')
    if (isLook(caller) && tool !== 'bot_item_list' && tool !== 'bot_suggest')
      return refuse(`Looking around is read-only, so ${tool} is not available.`)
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
        return listThreads(caller, parsed)
      case 'thread_report':
        return reportToParent(caller, parsed)
      case 'thread_ask':
        return askParent(caller, parsed)
      case 'thread_reply':
        return replyToQuestion(caller, parsed)
      case 'thread_stop':
        return stopFromTool(caller, parsed)
      case 'thread_approve':
        return approveRequest(caller, parsed)
      case 'thread_handoff':
        return handOff(caller, parsed)
      case 'project_ask':
        return askProject(caller, parsed)
      case 'bot_trigger_create':
      case 'bot_trigger_update':
      case 'bot_trigger_delete':
      case 'bot_trigger_list':
      case 'bot_item_add':
      case 'bot_item_update':
      case 'bot_item_list':
      case 'bot_suggest':
        return botTools?.(caller, tool, parsed) ?? refuse('Bots are not ready yet. Try again in a moment.')
      case 'automation_list':
      case 'automation_create':
      case 'automation_update':
      case 'automation_run':
      case 'automation_delete':
      case 'automation_history':
        return callAutomationTool(caller, tool, parsed)
      case 'job_hand_in':
      case 'job_update':
      case 'job_list':
      case 'job_create':
      case 'job_review':
      case 'job_plan':
        return jobTools?.(caller, tool, parsed) ?? refuse('Jobs are not ready yet. Try again in a moment.')
    }
  }
  const answer = await reply().catch(failure)
  const wasSeen = await ipc.threadsReply(callId, answer).catch((error: unknown) => {
    console.error('Thread tool reply failed', error)
    return false
  })
  if (tool === 'thread_create' || tool === 'project_ask') creating.settle(createKey(threadId, parsed), wasSeen)
}

// What each running turn carries, to hold it again if its agent never read the prompt.
type Carried = { ids: Array<string>; approvals: Array<string> }

const carried = new Map<string, Carried>()

// Approval requests a parent may answer, by request; `announced` ones already went to it.
type ApprovalNote = { parentId: string; text: string }

const approvalNotes = new Map<string, ApprovalNote>()

const announced = new Set<string>()

type Waiting = { kind: 'item' | 'approval'; id: string; text: string; sender: WorksFor }

const senderIn = (parent: Thread, threads: ReadonlyArray<Thread>, senderId: string) => {
  const sender = threads.find((thread) => thread.id === senderId)
  return sender ? worksFor(sender) : worksForOf(parent.bot, undefined)
}

const itemsWaitingFor = (parent: Thread, threads: ReadonlyArray<Thread>): Array<Waiting> =>
  pendingDelivery(parent.items).map(({ id, senderId, text }) => ({
    kind: 'item',
    id,
    text,
    sender: senderIn(parent, threads, senderId)
  }))

// What waits for this parent, with who each sender works for.
const waitingFor = (parent: Thread): Array<Waiting> => {
  const threads = threadsNow()
  const approvals = [...approvalNotes].flatMap(([key, note]) =>
    note.parentId === parent.id && !announced.has(key)
      ? [
          {
            kind: 'approval' as const,
            id: key,
            text: note.text,
            sender: senderIn(parent, threads, key.split('/')[0] ?? '')
          }
        ]
      : []
  )
  return [...itemsWaitingFor(parent, threads), ...approvals]
}

const take = (parentId: string, waiting: ReadonlyArray<Waiting>) => {
  if (waiting.length === 0) return []
  const idsOf = (kind: Waiting['kind']) => waiting.flatMap((entry) => (entry.kind === kind ? [entry.id] : []))
  const ids = idsOf('item')
  const approvals = idsOf('approval')
  if (ids.length > 0) changeItems(parentId, (items) => markSent(items, new Set(ids), Date.now()))
  for (const key of approvals) announced.add(key)
  const before = carried.get(parentId)
  carried.set(parentId, {
    ids: [...(before?.ids ?? []), ...ids],
    approvals: [...(before?.approvals ?? []), ...approvals]
  })
  return waiting.map((entry) => entry.text)
}

const takePending = (parentId: string, turn: WorksFor) => {
  withholdAnswers(parentId)
  const parent = findThread(parentId)
  return parent
    ? take(
        parentId,
        waitingFor(parent).filter((entry) => mayCarry(turn, entry.sender))
      )
    : []
}

// Starts a turn with what waits for this parent, when it is idle and may be woken. The turn works for the first
// sender, and what comes from anyone else gets the turn after it.
const deliverPending = (parentId: string) => {
  withholdAnswers(parentId)
  const parent = findThread(parentId)
  if (!parent || isRunning(parent) || parent.wakeOnResults === false || parent.archivedAt !== null) return
  const [first] = waitingFor(parent)
  if (first) deliverGroup(parent, first)
}

const deliverGroup = (parent: Thread, first: Waiting) => {
  const waiting = waitingFor(parent)
  const group = waiting.filter((entry) => isSameAsker(entry.sender, first.sender))
  const turn = group.reduce((lowest, entry) => strictest(lowest, entry.sender), first.sender)
  wakeThread(parent.id, wakePrompt(take(parent.id, group)), turn)
}

type HeldReports = { name: string; count: number }

// Reports for someone else that nothing will start a turn for: the thread is not woken by results, or it was cut off.
export const heldReportsOf = (threads: ReadonlyArray<Thread>, threadId: string): HeldReports | null => {
  const parent = threads.find((thread) => thread.id === threadId)
  if (!parent || isRunning(parent)) return null
  const waiting = itemsWaitingFor(parent, threads)
  const first = heldReport(waiting)
  if (!first?.sender.request) return null
  return {
    name: askerName(first.sender.request),
    count: waiting.filter((entry) => isSameAsker(entry.sender, first.sender)).length
  }
}

export const useHeldReports = (threadId: string) =>
  useWorkspace(useShallow((state) => heldReportsOf(state.threads, threadId)))

export const runHeldReports = (threadId: string) => {
  withholdAnswers(threadId)
  const parent = findThread(threadId)
  const first = parent && !isRunning(parent) ? heldReport(waitingFor(parent)) : null
  if (parent && first) deliverGroup(parent, first)
}

const addResult = (sub: Thread, parentId: string, text: string, status: ReportStatus, isDelivered: boolean) => {
  const now = Date.now()
  changeItems(parentId, (items) => [
    ...items,
    {
      id: newId(),
      kind: 'threadResult',
      threadId: sub.id,
      title: sub.title,
      text,
      status,
      at: now,
      delivered: isDelivered,
      ...(sub.asks && { asks: sub.asks }),
      ...(isDelivered && { deliveredAt: now })
    }
  ])
}

// `awaited`: a thread_wait of the parent hands it this result, so no turn is started for it.
const postResult = async (sub: Thread, status: TurnStatus, awaited: boolean, cutOff = false) => {
  const quiet = quietStops.get(sub.id)
  quietStops.delete(sub.id)
  const parent = sub.parent ? findThread(sub.parent.threadId) : undefined
  if (!parent) return
  const post = await ipc.threadsResult({
    threadId: sub.id,
    title: sub.title,
    outcome: status,
    report: sub.report ?? null,
    cutOff,
    reply: finalReply(sub.items),
    parentRunning: isRunning(parent),
    // Starting Mood Code must not start agents, so what quitting cut off waits for the parent's next turn.
    wake: parent.wakeOnResults !== false && !awaited && quiet === undefined && !cutOff
  })
  const isDelivered = awaited || quiet === 'knows'
  // Last, so a project that closed while the lines above waited counts too.
  if (sub.asks && !(await checkOpenTo(parent, sub.asks.projectId)))
    addResult(sub, parent.id, closedText(sub.title, sub.id), 'failed', isDelivered)
  else addResult(sub, parent.id, post.text, post.status, isDelivered)
  if (post.wake === 'now' || (sub.asks && post.wake === 'afterTurn')) deliverPending(parent.id)
}

const tellParent = (sub: Thread, what: string, status: ReportStatus, mayWake: boolean) => {
  if (!sub.parent) return
  addResult(sub, sub.parent.threadId, `Sub-thread "${sub.title}" (${sub.id}) ${what}.`, status, false)
  settleWaiters()
  if (mayWake) deliverPending(sub.parent.threadId)
}

const countUnmerged = async (sub: Thread) => {
  const path = sub.worktree?.path
  if (sub.parent?.workspace !== 'own' || sub.bot || path == null) return
  const files = await ipc.worktreeUnmerged(path, sub.id).catch(() => null)
  if (files === null) return
  change(sub.id, (thread) =>
    thread.parent ? { ...thread, parent: { ...thread.parent, unmerged: files > 0 ? files : undefined } } : thread
  )
}

// `thread` is as its turn left it: a queued prompt may already have started the next one.
const handleTurnEnd = (thread: Thread, status: TurnStatus) => {
  const threadId = thread.id
  returnedNeeds.delete(threadId)
  abandonWaiters(threadId)
  const sent = carried.get(threadId)
  carried.delete(threadId)
  if (status !== 'done' && sent && !wasRead(thread.items)) {
    if (sent.ids.length > 0) changeItems(threadId, (items) => markUnsent(items, new Set(sent.ids)))
    for (const key of sent.approvals) announced.delete(key)
  }
  if (thread.parent) {
    const parentId = thread.parent.threadId
    const parent = findThread(parentId)
    const questions = (parent?.items ?? []).filter(
      (item): item is ThreadQuestionItem =>
        item.kind === 'threadQuestion' && item.threadId === threadId && item.answer === null && !item.closed
    )
    // The call that waited died with the turn, so a later answer goes out as a message.
    for (const question of questions) answerers.delete(question.id)
    if (questions.length > 0 && status !== 'done') changeItems(parentId, (items) => closeQuestions(items, threadId))
    const awaited = isAwaited(threadId)
    settleWaiters()
    // It ended its turn to wait for the answer: that is no result, and the question is already there.
    if (questions.length === 0 || status !== 'done')
      void postResult(thread, status, awaited).catch((error: unknown) =>
        console.error('Posting a sub-thread result failed', error)
      )
    void countUnmerged(thread)
  }
  if (status === 'done') deliverPending(threadId)
}

let recheckTimer: ReturnType<typeof setTimeout> | undefined

// Starts waiting sub-threads as phases complete and slots free up, and blocks those whose phase did not.
const takeNextSteps = (mayWake = true) => {
  const { start, block, clear, cancel, emptied, recheckAt } = nextSteps(
    threadsNow(),
    useSettings.getState().subThreadsMax,
    Date.now()
  )
  for (const id of clear) clearWaiting(id)
  for (const id of cancel) cancelWaiting(id)
  for (const id of emptied) {
    const sub = findThread(id)
    cancelWaiting(id)
    if (sub) tellParent(sub, 'never started: the user removed its prompt', 'failed', mayWake)
  }
  for (const { id, blockedBy } of block) {
    const sub = findThread(id)
    if (!sub?.parent) continue
    change(id, (thread) => {
      if (!thread.parent) return thread
      const { waiting: _gone, ...parent } = thread.parent
      return { ...thread, parent: { ...parent, blockedBy } }
    })
    const why =
      blockedBy.reason === 'deleted'
        ? 'a sub-thread it depends on was deleted'
        : `"${blockedBy.title}" did not complete`
    tellParent(sub, `is blocked: ${why}, so it did not start. thread_send starts it anyway`, 'blocked', false)
    // The failed phase posts its own result a moment later, and one turn is enough for both.
    const { threadId } = sub.parent
    if (mayWake) setTimeout(() => deliverPending(threadId), BLOCKED_DELAY_MS)
  }
  for (const id of start) {
    addPhaseContext(id)
    clearWaiting(id)
    startQueued(id)
  }
  clearTimeout(recheckTimer)
  if (recheckAt !== null) recheckTimer = setTimeout(takeNextSteps, Math.max(0, recheckAt - Date.now()) + 50)
}

// A phase was described before the ones it waits for ran, so it hears at its start what they did and where.
const addPhaseContext = (threadId: string) =>
  change(threadId, (thread) => {
    const [first, ...rest] = thread.queue
    const phases = (thread.parent?.dependsOn ?? []).flatMap((id) => findThread(id) ?? [])
    if (!first || phases.length === 0 || !neverStarted(thread)) return thread
    return { ...thread, queue: [{ ...first, text: `${first.text}\n\n${phaseContext(phases)}` }, ...rest] }
  })

const clearWaiting = (threadId: string) =>
  change(threadId, (thread) => {
    if (!thread.parent) return thread
    const { waiting: _done, blockedBy: _over, ...parent } = thread.parent
    return { ...thread, parent }
  })

let isSchedulingSteps = false

// One pass per batch of store changes, after the change that caused it is complete.
const scheduleSteps = () => {
  if (isSchedulingSteps) return
  isSchedulingSteps = true
  queueMicrotask(() => {
    isSchedulingSteps = false
    takeNextSteps()
    stopSlowQuestions()
    refreshAutoClose()
  })
}

const considerApproval = async (threadId: string, request: PendingApproval) => {
  const sub = findThread(threadId)
  const parent = sub?.parent ? findThread(sub.parent.threadId) : undefined
  if (!sub || !parent || !useSettings.getState().coordinatorsApprove) return
  const told = await approvalText(parent, sub, request)
  const isOpen = useApprovals.getState().byThread[threadId]?.some((pending) => pending.requestId === request.requestId)
  if (!told?.isAllowed || !isOpen) return
  approvalNotes.set(requestKey(threadId, request.requestId), { parentId: parent.id, text: told.text })
  deliverPending(parent.id)
}

type ApprovalsByThread = ReturnType<typeof useApprovals.getState>['byThread']

const handleApprovals = (now: ApprovalsByThread, before: ApprovalsByThread) => {
  for (const threadId of new Set([...Object.keys(now), ...Object.keys(before)])) {
    const open = now[threadId] ?? []
    const known = before[threadId] ?? []
    if (open === known) continue
    for (const request of known) {
      if (open.includes(request)) continue
      const key = requestKey(threadId, request.requestId)
      approvalNotes.delete(key)
      announced.delete(key)
    }
    for (const request of open) {
      if (known.includes(request)) continue
      void considerApproval(threadId, request).catch((error: unknown) =>
        console.error('Could not tell the parent about an approval request', error)
      )
    }
  }
  settleWaiters()
  refreshAutoClose()
}

const startedAt = Date.now()

const heldAt = new Map<string, number>()

let focusedId: string | null = null

let closeTimer: ReturnType<typeof setTimeout> | undefined

const focusedThreadId = () => {
  const { splits, focused } = useSplits.getState()
  return useWorkspace.getState().viewingThreadId === null ? null : (splits[focused]?.threadId ?? null)
}

const refreshAutoClose = () => {
  const now = Date.now()
  const focus = focusedThreadId()
  if (focusedId !== null && focusedId !== focus) heldAt.set(focusedId, now)
  focusedId = focus
  const threads = threadsNow()
  const closesAt: Record<string, number> = {}
  const due: Array<string> = []
  let heldId: string | null = null
  if (useSettings.getState().subThreadsAutoClose) {
    for (const thread of threads) {
      if (!thread.parent) continue
      const at = autoCloseAt(thread, threads, {
        hasOpenRequest: hasOpenRequest(thread.id),
        heldAt: Math.max(startedAt, heldAt.get(thread.id) ?? 0)
      })
      if (at === null) continue
      if (thread.id === focus) {
        heldId = focus
        continue
      }
      if (at <= now) due.push(thread.id)
      else closesAt[thread.id] = at
    }
  }
  useAutoClose.getState().set({ closesAt, heldId })
  clearTimeout(closeTimer)
  const next = Math.min(...Object.values(closesAt))
  if (Number.isFinite(next)) closeTimer = setTimeout(refreshAutoClose, next - now + 50)
  for (const id of due) {
    settleKeepingWorktree(id)
    void closeSession(id)
  }
}

export const keepSubThreadOpen = (threadId: string) =>
  change(threadId, (thread) => (thread.parent ? { ...thread, parent: { ...thread.parent, keepOpen: true } } : thread))

// True when the user has to say first what happens to its running and waiting sub-threads.
export const askAboutSubThreads = (threadId: string, verb: ParentRemoval['verb']) => {
  if (liveChildren(threadsNow(), threadId).length === 0) return false
  useParentRemoval.getState().ask({ threadId, verb })
  return true
}

export const removeParent = ({ threadId, verb }: ParentRemoval, keepsSubThreads: boolean) => {
  for (const child of liveChildren(threadsNow(), threadId)) {
    if (keepsSubThreads) change(child.id, ({ parent: _gone, ...thread }) => thread)
    else stopWithDescendants(child.id, true)
  }
  if (verb === 'delete') deleteThread(threadId)
  else setThreadArchived(threadId, true)
}

const postCutOff = () => {
  for (const thread of threadsNow()) {
    if (!thread.cutOff) continue
    change(thread.id, ({ cutOff: _told, ...rest }) => rest)
    if (!thread.parent) continue
    const parentId = thread.parent.threadId
    if (findThread(parentId)) changeItems(parentId, (items) => closeQuestions(items, thread.id))
    void postResult(thread, 'stopped', false, true).catch((error: unknown) =>
      console.error('Posting a sub-thread result failed', error)
    )
  }
}

export const watchOrchestration = () => {
  onTurnEnd(handleTurnEnd)
  onRedeliver(deliverPending)
  onTurnStart((threadId, prompt, turn) => {
    if (withPending([''], prompt) === null) return null
    return withPending(takePending(threadId, turn), prompt)
  })
  ipc
    .threadsAttach((call) => void handleCall(call))
    .catch((error: unknown) => console.error('Thread tools attach failed', error))
  postCutOff()
  takeNextSteps(false)
  refreshAutoClose()
  const unsubscribes = [
    useWorkspace.subscribe((state, previous) => {
      if (state.threads !== previous.threads) {
        for (const id of orphanedNow(state.threads, previous.threads)) {
          if (!quietStops.has(id)) stopWithDescendants(id, true)
        }
        scheduleSteps()
      }
      if (state.projects !== previous.projects) recheckQuestions()
      if (state.viewingThreadId !== previous.viewingThreadId) refreshAutoClose()
    }),
    useSettings.subscribe((state, previous) => {
      if (state.subThreadsMax !== previous.subThreadsMax) scheduleSteps()
      if (state.subThreadsAutoClose !== previous.subThreadsAutoClose) refreshAutoClose()
      if (state.coordinatorsApprove && !previous.coordinatorsApprove) {
        handleApprovals(useApprovals.getState().byThread, {})
      }
    }),
    useMemory.subscribe((state, previous) => {
      const isSame =
        state.enabled === previous.enabled &&
        state.disabledProjects === previous.disabledProjects &&
        state.privateProjects === previous.privateProjects
      if (!isSame) recheckQuestions()
    }),
    useSplits.subscribe(refreshAutoClose),
    useApprovals.subscribe((state, previous) => handleApprovals(state.byThread, previous.byThread)),
    useQuestions.subscribe(() => {
      settleWaiters()
      refreshAutoClose()
    })
  ]
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe()
    clearTimeout(recheckTimer)
    clearTimeout(closeTimer)
    clearTimeout(questionTimer)
  }
}

export const setWakeOnResults = (threadId: string, on: boolean) =>
  change(threadId, ({ wakeOnResults: _old, ...thread }) => (on ? thread : { ...thread, wakeOnResults: false }))

export const canMergeIntoParent = (thread: Thread, threads: ReadonlyArray<Thread>) =>
  thread.parent?.workspace === 'own' &&
  thread.worktree?.path != null &&
  thread.bot === undefined &&
  threads.some((candidate) => candidate.id === thread.parent?.threadId)

type ParentMerge = { kind: 'merged'; files: number; title: string } | { kind: 'running' | 'gone' }

export const mergeFilesIntoParent = async (threadId: string): Promise<ParentMerge> => {
  const asked = findThread(threadId)
  if (asked) await removalOf(asked)
  const sub = findThread(threadId)
  const parent = sub?.parent ? findThread(sub.parent.threadId) : undefined
  const path = sub?.worktree?.path
  if (!sub || !parent || !path) return { kind: 'gone' }
  if (isRunning(sub) || isRunning(parent)) return { kind: 'running' }
  const { projects } = useWorkspace.getState()
  const project = projects.find((candidate) => candidate.id === parent.projectId)
  // Without its worktree the parent's folder would be the project's own, where nobody asked to merge.
  if (parent.removedWorktree && project) await restoreWorktree(parent.id, project, parent.removedWorktree)
  const root = threadRootIn(projects, findThread(parent.id) ?? parent)
  if (!root) return { kind: 'gone' }
  const { files } = await ipc.worktreeMergeIntoParent(root, path, sub.id)
  void countUnmerged(sub)
  return { kind: 'merged', files, title: parent.title }
}

export const parentMergeBusyText = () => t`Both the sub-thread and its parent must be idle to merge.`

export const mergeIntoParent = async (threadId: string) => {
  try {
    const result = await mergeFilesIntoParent(threadId)
    if (result.kind === 'running') toast.error(t`Stop the agents first`, { description: parentMergeBusyText() })
    if (result.kind !== 'merged') return
    const { files, title } = result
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
