import { plural, t } from '@lingui/core/macro'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { RefObject } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import {
  asUntrusted,
  askerName,
  isLimited,
  isSameAsker,
  isShared,
  lowerAccess,
  strictest,
  worksFor,
  worksForOf
} from '@/features/bots/caps'
import { isLook, isOnBotPage } from '@/features/bots/chats'
import { noticeOf } from '@/features/bots/notices'
import type { ComposerImage, ComposerSubmission } from '@/features/composer/types'
import {
  attachmentMention,
  commandName,
  isGrantableDir,
  outsideDirs,
  replaceAttachmentTokens
} from '@/features/composer/utils'
import {
  answerApprovalOnEnvironment,
  answerQuestionOnEnvironment,
  isComputeRunning,
  runOnEnvironment,
  stopOnEnvironment
} from '@/features/environments/compute'
import { NOT_ON_REMOTE } from '@/features/environments/constants'
import {
  isRemote,
  isRemoteThread,
  refuseOnRemote,
  remoteAnswerApproval,
  remoteAnswerQuestion,
  remoteSend,
  remoteSetChoice,
  remoteSettle,
  remoteSnooze,
  remoteStop
} from '@/features/environments/utils'
import { baseName } from '@/features/files/paths'
import { canBeReadOnly } from '@/features/jobs/helpers'
import { areJobsGoing } from '@/features/jobs/rest'
import { isHeldByJob, isKeptFromPushing, isReadOnlyJob, jobOfThread, readsWeb, useJobs } from '@/features/jobs/store'
import { useMemory } from '@/features/memory/store'
import { memoryRequestFor } from '@/features/memory/utils'
import { capabilitiesOf, useProviders } from '@/features/models/store'
import type { InstanceUsage, ModelChoice } from '@/features/models/types'
import {
  choiceLabel,
  defaultInstanceId,
  instanceIdKind,
  isSignedIn,
  providerLabel,
  refOf
} from '@/features/models/utils'
import { turnEndEvent } from '@/features/notifications/rules'
import { notify } from '@/features/notifications/utils'
import { coordinatorAnswer, recordAnswer } from '@/features/orchestration/answers'
import { didNotComplete } from '@/features/orchestration/views'
import { linkPullRequests, onPullRequestsMerged } from '@/features/pull-requests/utils'
import { activeAutomationOf, rulesAutomationOf } from '@/features/schedules/active'
import { useSettings } from '@/features/settings/store'
import type { FallbackEntry, ToolCallsMode } from '@/features/settings/types'
import { commitInstanceOf } from '@/features/settings/utils'
import { isThreadShown } from '@/features/splits/utils'
import { forgetGuess, getsSuggestedPrompts, noteGuess } from '@/features/suggested-prompts/utils'
import { isHiddenThread } from '@/features/workspace/order'
import { newId, useWorkspace } from '@/features/workspace/store'
import type {
  ChatItem,
  FileSnapshot,
  NoticeAction,
  Project,
  ProjectId,
  Prompt,
  PromptRequest,
  QueuedPrompt,
  RemovedWorktree,
  SubThread,
  SubThreadStatus,
  Thread,
  ThreadFallback,
  TurnRecord,
  TurnStatus,
  UserItem,
  WorksFor
} from '@/features/workspace/types'
import { snoozeThread, titleFromPrompt } from '@/features/workspace/utils'
import { onWorktreeLeft, removalOf } from '@/features/worktrees/removal'
import { removedAt, runningSharer, targetOf } from '@/features/worktrees/targets'
import type { WorkspaceChoice } from '@/features/worktrees/types'
import { checkUsage, noticeEdit } from '@/features/worktrees/unused'
import {
  createThreadWorktree,
  deleteWorktreeOfDeletedThread,
  newThreadWorktree,
  restoreWorktree
} from '@/features/worktrees/utils'
import { useNow as useTickingNow } from '@/hooks/use-now'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type {
  Access,
  AgentKind,
  ApprovalDecision,
  InstanceRef,
  ProviderInstance,
  RuleKind,
  SessionEvent,
  SessionInfo,
  SessionOptions,
  TakenSnapshot,
  ToolEdit
} from '@/lib/ipc'
import { prefersReducedMotion } from '@/lib/motion'
import { automatePrompt } from './automate'
import { cliEntries } from './composer-entries'
import {
  AUTOMATE_COMMAND,
  DELTA_FLUSH_MS,
  HANDOFF_COUNTDOWN_MS,
  LIMIT_RESUME_PROMPT,
  PROMPT_FLASH_MS,
  PROMPT_PREVIEW_CHARS,
  PROMPT_RAIL_MIN_MARK_SPACING_PX,
  PROMPT_RAIL_TARGET_OFFSET_PX,
  SIDE_QUESTION_COMMAND
} from './constants'
import {
  accountLabel,
  canSwitchBack,
  entryChoice,
  handoffParts,
  newThreadFallback,
  nextFallback,
  recordLimit
} from './fallback'
import { answeredQuestions } from './questions'
import { pruneSnapshots, recordTurnEnd, recordingSettled } from './recordings'
import { isIdle, mergedVerdict } from './settle'
import { firstPromptOf, snapshotRefOf, snapshotTurnOf, withoutFileSnapshot, withoutFileSnapshots } from './snapshots'
import { scrollToTop } from './stick'
import { useApprovals, useDirGrants, useKeepAwake, useQuestionDrafts, useQuestions, useRewind } from './store'
import { writeTitleOfAnswer, writeTitleOfPrompt } from './titles'
import { editCounts } from './tool-runs'
import type { PromptRailItem, RailView } from './types'

const findInstance = (instanceId: string) =>
  useProviders.getState().instances.find((candidate) => candidate.id === instanceId)

export const choiceProvider = (choice: ModelChoice): AgentKind =>
  findInstance(choice.instanceId)?.kind ?? instanceIdKind(choice.instanceId) ?? useSettings.getState().defaultAgent

export const defaultChoice = (agent: AgentKind): ModelChoice => {
  const { defaultAgent, defaultInstance, defaultModel, defaultEffort, access } = useSettings.getState()
  const isDefault = agent === defaultAgent
  const instance = isDefault
    ? commitInstanceOf(agent, defaultInstance, useProviders.getState().instances)
    : useProviders.getState().defaultInstance(agent)
  return {
    instanceId: instance?.id ?? defaultInstanceId(agent),
    model: isDefault && defaultModel !== '' ? defaultModel : null,
    effort: isDefault && defaultModel !== '' && defaultEffort !== '' ? defaultEffort : null,
    fast: false,
    ultracode: false,
    access
  }
}

// A disabled or deleted instance cannot start a thread: its choice moves to an enabled instance, of the same kind
// if any. Before the instances load nothing is known to be missing, so the choice stays.
export const usableChoice = (
  choice: ModelChoice,
  instances: ReadonlyArray<ProviderInstance> = useProviders.getState().instances
): ModelChoice => {
  if (instances.length === 0) return choice
  const instance = instances.find((candidate) => candidate.id === choice.instanceId)
  if (instance?.enabled === true) return choice
  const kind = instance?.kind ?? instanceIdKind(choice.instanceId)
  const sameKind = instances.find((candidate) => candidate.enabled && candidate.kind === kind)
  if (sameKind) return { ...choice, instanceId: sameKind.id }
  const other = instances.find((candidate) => candidate.enabled)
  return other ? { ...defaultChoice(other.kind), instanceId: other.id, access: choice.access } : choice
}

// Access always starts from the Settings default; the rest of the last choice carries over.
export const newThreadChoice = (): ModelChoice => {
  const lastChoice = useProviders.getState().lastChoice
  const { defaultAgent, access } = useSettings.getState()
  return usableChoice(lastChoice ? { ...lastChoice, access } : defaultChoice(defaultAgent))
}

type FallbackSource = {
  instances: ReadonlyArray<ProviderInstance>
  usage: Record<string, InstanceUsage>
  fallbackChain: ReadonlyArray<FallbackEntry>
}

const usageFallback = (choice: ModelChoice, source: FallbackSource, now: number) =>
  newThreadFallback(choice, source.fallbackChain, source.instances, source.usage, now)

type NewThreadSource = FallbackSource & {
  picked: ModelChoice | null
  project: Project | null
  lastChoice: ModelChoice | null
  defaultAccess: ModelChoice['access']
}

// A hand pick always wins over the fallback.
export const pickNewThreadChoice = (source: NewThreadSource, now: number) => {
  const { picked, project, lastChoice, defaultAccess, instances } = source
  const usual = usableChoice(
    picked ?? project?.threadDefaults ?? (lastChoice ? { ...lastChoice, access: defaultAccess } : newThreadChoice()),
    instances
  )
  const fallback = picked ? null : usageFallback(usual, source, now)
  return { choice: fallback ?? usual, fallback }
}

export const projectThreadChoice = (project: Project | null, now: number) => {
  const { instances, usage, lastChoice } = useProviders.getState()
  const { fallbackChain, access } = useSettings.getState()
  return pickNewThreadChoice(
    { picked: null, project, lastChoice, defaultAccess: access, instances, usage, fallbackChain },
    now
  ).choice
}

export const threadChoice = (thread: Thread) => thread.choice ?? defaultChoice(thread.agent)

// Falling back to the default config folder could run a deleted instance's thread under another account.
const instanceRefOf = (choice: ModelChoice, agent: AgentKind): InstanceRef => {
  const instance = findInstance(choice.instanceId)
  if (instance) return refOf(instance)
  if (useProviders.getState().instances.length > 0) {
    throw new Error(t`The provider instance this thread used was deleted. Pick another model to continue.`)
  }
  return { provider: agent, configDir: null }
}

const optionsOf = (
  { model, effort, fast, ultracode, access }: ModelChoice,
  thread: Thread | undefined
): SessionOptions => ({
  model,
  effort,
  fast,
  ultracode,
  access,
  extraDirs: thread?.extraDirs ?? [],
  leaveOutCredits: useSettings.getState().agentCredits === 'leaveOut',
  suggestPrompts: thread !== undefined && getsSuggestedPrompts(thread)
})

export const isRunning = (thread: Thread) => thread.turnStartedAt !== null

// Null for a remote thread: its folder is on the other machine, so nothing here reads or runs in it.
export const threadRootIn = (projects: Array<Project>, thread: Thread) =>
  isRemote(thread)
    ? null
    : (thread.cwd ??
      thread.worktree?.path ??
      (thread.projectId === null
        ? thread.scratchPath
        : (projects.find((project) => project.id === thread.projectId)?.path ?? null)))

// A branch switch changes the files under every thread working in that folder, not only the one asking.
export const useIsFolderBusy = (root: string | null) =>
  useWorkspace(
    (state) =>
      root !== null &&
      state.threads.some((thread) => isRunning(thread) && threadRootIn(state.projects, thread) === root)
  )

// The commands and skills the thread's instance offers, for showing `/name` tokens as chips.
export const useSkillNames = (threadId: string) => {
  const agent = useThreadField(threadId, 'agent')
  const answers = useThreadField(threadId, 'asks') !== undefined
  const instanceId = useThreadField(threadId, 'choice')?.instanceId ?? null
  const commands = useProviders((state) => (instanceId ? state.catalogs[instanceId]?.commands : undefined))
  const hasSideQuestion = useProviders(
    (state) => !answers && state.kinds.find((info) => info.kind === agent)?.capabilities.sideQuestion === true
  )
  return useMemo(
    () =>
      new Set([
        AUTOMATE_COMMAND,
        ...(hasSideQuestion ? [SIDE_QUESTION_COMMAND] : []),
        ...(commands ?? []).map(commandName)
      ]),
    [hasSideQuestion, commands]
  )
}

export const useThreadField = <K extends keyof Thread>(threadId: string, key: K) =>
  useWorkspace((state) => state.threads.find((thread) => thread.id === threadId)?.[key])

// What the composer sends counts as the owner's, so words that came from anyone else must not get into it.
export const mayReturnToComposer = (bot: Thread['bot'], item: UserItem) => worksForOf(bot, item).request === undefined

export const promptHistory = (bot: Thread['bot'], items: Array<ChatItem>) =>
  items
    .filter((item): item is UserItem => item.kind === 'user' && mayReturnToComposer(bot, item))
    .map((item) => item.text)

export const revertBlockedReason = (snapshot: FileSnapshot) => {
  switch (snapshot.kind) {
    case 'turn':
    case 'taken':
      return null
    case 'notGitRepo':
      return t`This folder is not a git repository`
    case 'none':
      return t`No file snapshot for this prompt`
  }
}

export const toComposerImages = (prompt: Pick<Prompt, 'images'>): Array<ComposerImage> =>
  prompt.images.map((image) => ({
    ...image,
    id: newId(),
    previewUrl: `data:${image.mediaType};base64,${image.dataBase64}`
  }))

export const toPrompt = (submission: ComposerSubmission, root: string | null): Prompt => ({
  by: 'owner',
  typed: true,
  text: replaceAttachmentTokens(submission.text, submission.attachments, (attachment) =>
    attachmentMention(attachment, root)
  ),
  images: submission.images.map(({ name, mediaType, dataBase64 }) => ({ name, mediaType, dataBase64 }))
})

// The prompt that owns the item: forking from a reply forks from the turn that produced it.
const turnPromptOf = (items: Array<ChatItem>, itemId: string) => {
  const index = items.findIndex((item) => item.id === itemId)
  if (index === -1) return null
  const promptIndex = items.findLastIndex((item, position) => position <= index && item.kind === 'user')
  const prompt = items[promptIndex]
  if (prompt?.kind !== 'user') return null
  const next = items.findIndex((item, position) => position > promptIndex && item.kind === 'user')
  return { prompt, end: next === -1 ? items.length : next }
}

const subThreadsShownIn = (items: Array<ChatItem>, subThreads: Array<SubThread>) => {
  const cards = new Set(items.flatMap((item) => (item.kind === 'subThread' ? [item.subThreadId] : [])))
  return subThreads.filter((sub) => cards.has(sub.id))
}

type Target = string | null

const subThreadPlaceholder = (id: string): SubThread => ({
  id,
  kind: 'subagent',
  title: t`Subagent`,
  description: '',
  status: 'running',
  createdAt: Date.now(),
  items: []
})

const changeItems = (thread: Thread, target: Target, change: (items: Array<ChatItem>) => Array<ChatItem>) => {
  if (target === null) return { ...thread, items: change(thread.items) }
  const exists = thread.subThreads.some((sub) => sub.id === target)
  const subThreads = exists ? thread.subThreads : [...thread.subThreads, subThreadPlaceholder(target)]
  return {
    ...thread,
    subThreads: subThreads.map((sub) => (sub.id === target ? { ...sub, items: change(sub.items) } : sub))
  }
}

const changeSubThread = (thread: Thread, id: string, patch: Partial<SubThread>) => ({
  ...thread,
  subThreads: thread.subThreads.map((sub) => (sub.id === id ? { ...sub, ...patch } : sub))
})

const patchTool = (items: Array<ChatItem>, toolId: string, output: string, isError: boolean) => {
  let found = false
  const next = items.map((item) => {
    if (item.kind !== 'tool' || item.toolId !== toolId) return item
    found = true
    return { ...item, output, isError }
  })
  return found ? next : null
}

const patchToolEdits = (items: Array<ChatItem>, toolId: string, edits: Array<ToolEdit>) => {
  let found = false
  const next = items.map((item) => {
    if (item.kind !== 'tool' || item.toolId !== toolId) return item
    found = true
    return { ...item, edits, ...editCounts(edits) }
  })
  return found ? next : null
}

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

const change = (threadId: string, update: (thread: Thread) => Thread) =>
  useWorkspace.getState().changeThread(threadId, update)

// The pending start must be saved, so a restart rebuilds the same fork, rewind or fresh start.
const applyInfo = (threadId: string, info: SessionInfo) => {
  const thread = findThread(threadId)
  if (!thread) return
  const externalId = info.providerSessionId ?? thread.externalId
  const samePending = JSON.stringify(info.pendingStart) === JSON.stringify(thread.pendingStart)
  if (externalId === thread.externalId && samePending) return
  useWorkspace.getState().updateThread(threadId, { externalId, pendingStart: info.pendingStart })
}

type LiveState = {
  streaming: Map<string, string>
  // What the running turn has used so far.
  tokens: number
  deltas: Map<string, string>
  flushTimer: ReturnType<typeof setTimeout> | null
  lastError: string | null
  stopRequested: boolean
  sendNowId: string | null
  // Typed to go right away while another one was still waiting for the turn to stop.
  rightAwayIds: Set<string>
  // Set when the running turn reported a usage limit; `resetsAt` null when the CLI gave no time.
  limit: { resetsAt: number | null } | null
  // The reset an automatic resume already waited for; another limit with no later reset waits for the user instead.
  autoResumedFor: number | null
  // New attached folders that the open CLI process has not been told about yet.
  dirsChanged: boolean
  // The most the open CLI process may use, for a turn someone else asked for; null at the thread's own access.
  accessCap: Access | null
  // Set while the first turn after moving to another account of the same agent runs: if it fails before any reply,
  // the session did not survive the copy and the thread is handed off instead.
  continuation: { interruptedId: string | null } | null
  // Development only: the running turn ends as if the account hit its usage limit.
  simulatedLimit: { resetsAt: number } | null
}

const opened = new Map<string, Promise<void>>()
const liveStates = new Map<string, LiveState>()

const liveState = (threadId: string) => {
  let state = liveStates.get(threadId)
  if (!state) {
    state = {
      streaming: new Map(),
      tokens: 0,
      deltas: new Map(),
      flushTimer: null,
      lastError: null,
      stopRequested: false,
      sendNowId: null,
      rightAwayIds: new Set(),
      limit: null,
      autoResumedFor: null,
      dirsChanged: false,
      accessCap: null,
      continuation: null,
      simulatedLimit: null
    }
    liveStates.set(threadId, state)
  }
  return state
}

const targetKey = (target: Target) => target ?? ''
const keyTarget = (key: string): Target => (key === '' ? null : key)

const appendStreamed = (threadId: string, target: Target, text: string) => {
  const live = liveState(threadId)
  const key = targetKey(target)
  const streamingId = live.streaming.get(key)
  change(threadId, (thread) =>
    changeItems(thread, target, (items) => {
      if (streamingId && items.some((item) => item.id === streamingId)) {
        return items.map((item) =>
          item.id === streamingId && item.kind === 'assistant' ? { ...item, text: item.text + text } : item
        )
      }
      const id = newId()
      live.streaming.set(key, id)
      return [...items, { id, kind: 'assistant', text }]
    })
  )
}

const flushDeltas = (threadId: string) => {
  const live = liveStates.get(threadId)
  if (!live) return
  if (live.flushTimer !== null) clearTimeout(live.flushTimer)
  live.flushTimer = null
  const pending = [...live.deltas]
  live.deltas.clear()
  for (const [key, text] of pending) appendStreamed(threadId, keyTarget(key), text)
}

const queueDelta = (threadId: string, target: Target, text: string) => {
  const live = liveState(threadId)
  const key = targetKey(target)
  live.deltas.set(key, (live.deltas.get(key) ?? '') + text)
  live.flushTimer ??= setTimeout(() => flushDeltas(threadId), DELTA_FLUSH_MS)
}

const finishText = (threadId: string, target: Target, text: string) => {
  const live = liveState(threadId)
  const key = targetKey(target)
  const streamingId = live.streaming.get(key)
  live.streaming.delete(key)
  let itemId: string | null = null
  change(threadId, (thread) =>
    changeItems(thread, target, (items) => {
      if (streamingId && items.some((item) => item.id === streamingId)) {
        itemId = streamingId
        return items.map((item) => (item.id === streamingId && item.kind === 'assistant' ? { ...item, text } : item))
      }
      if (!text.trim()) return items
      itemId = newId()
      return [...items, { id: itemId, kind: 'assistant', text }]
    })
  )
  linkFrom(threadId, target === null ? itemId : null, text)
}

const linkFrom = (threadId: string, itemId: string | null, text: string) => {
  const thread = findThread(threadId)
  if (thread) void linkPullRequests(threadId, threadRootIn(useWorkspace.getState().projects, thread), itemId, text)
}

const appendItem = (threadId: string, target: Target, item: ChatItem) =>
  change(threadId, (thread) => changeItems(thread, target, (items) => [...items, item]))

export const appendNotice = (threadId: string, text: string, tone: 'info' | 'error', action?: NoticeAction) =>
  appendItem(threadId, null, { id: newId(), kind: 'notice', text, tone, ...(action && { action }) })

const backgroundEndedNote = (count: number) =>
  plural(count, {
    one: 'The agent had to start again to use the new settings. That ended # background task that was still running.',
    other:
      'The agent had to start again to use the new settings. That ended # background tasks that were still running.'
  })

const resolveQuestion = (threadId: string, requestId: string, answers: Array<string> | null) => {
  const pending = useQuestions.getState().byThread[threadId]?.find((question) => question.requestId === requestId)
  useQuestions.getState().remove(threadId, requestId)
  useQuestionDrafts.getState().drop(requestId)
  if (!pending) return
  appendItem(threadId, null, {
    id: newId(),
    kind: 'questions',
    questions: answeredQuestions(pending.questions),
    answers
  })
}

const clearQuestions = (threadId: string) => {
  for (const question of useQuestions.getState().byThread[threadId] ?? []) {
    useQuestionDrafts.getState().drop(question.requestId)
  }
  useQuestions.getState().clear(threadId)
}

const upsertSubagent = (threadId: string, event: Extract<SessionEvent, { type: 'subagent' }>) =>
  change(threadId, (thread) => {
    const existing = thread.subThreads.find((sub) => sub.id === event.id)
    if (existing) {
      return changeSubThread(thread, event.id, {
        status: event.status,
        title: event.name || existing.title,
        description: event.description || existing.description,
        endedAt: event.status === 'running' ? undefined : (existing.endedAt ?? Date.now())
      })
    }
    const sub: SubThread = {
      id: event.id,
      kind: 'subagent',
      title: event.name,
      description: event.description,
      status: event.status,
      createdAt: Date.now(),
      ...(event.status === 'running' ? {} : { endedAt: Date.now() }),
      items: []
    }
    return {
      ...thread,
      subThreads: [...thread.subThreads, sub],
      items: [...thread.items, { id: newId(), kind: 'subThread', subThreadId: sub.id }]
    }
  })

const handleEvent = (threadId: string, event: SessionEvent) => {
  if (event.type !== 'textDelta') flushDeltas(threadId)
  const workspace = useWorkspace.getState()
  switch (event.type) {
    case 'started':
      workspace.updateThread(threadId, { externalId: event.providerSessionId })
      return
    case 'textDelta':
      queueDelta(threadId, event.parentToolUseId, event.text)
      return
    case 'text':
      finishText(threadId, event.parentToolUseId, event.text)
      return
    case 'tool':
      liveState(threadId).streaming.delete(targetKey(event.parentToolUseId))
      appendItem(threadId, event.parentToolUseId, {
        id: newId(),
        kind: 'tool',
        toolId: event.id,
        name: event.name,
        detail: event.detail,
        output: null,
        isError: false,
        startedAt: Date.now()
      })
      return
    case 'toolEdits':
      change(threadId, (thread) => {
        const items = patchToolEdits(thread.items, event.id, event.edits)
        if (items) return { ...thread, items }
        for (const sub of thread.subThreads) {
          const subItems = patchToolEdits(sub.items, event.id, event.edits)
          if (subItems) return changeSubThread(thread, sub.id, { items: subItems })
        }
        return thread
      })
      noticeEdit(threadId)
      return
    case 'thinking':
      liveState(threadId).streaming.delete(targetKey(event.parentToolUseId))
      appendItem(threadId, event.parentToolUseId, { id: newId(), kind: 'thinking', text: event.text })
      return
    case 'toolResult':
      change(threadId, (thread) => {
        const items = patchTool(thread.items, event.id, event.output, event.isError)
        if (items) return { ...thread, items }
        for (const sub of thread.subThreads) {
          const subItems = patchTool(sub.items, event.id, event.output, event.isError)
          if (subItems) return changeSubThread(thread, sub.id, { items: subItems })
        }
        return thread
      })
      if (event.output) {
        const tool = findThread(threadId)?.items.find((item) => item.kind === 'tool' && item.toolId === event.id)
        linkFrom(threadId, tool?.id ?? null, event.output)
      }
      return
    case 'subagent':
      upsertSubagent(threadId, event)
      return
    case 'turnTokens':
      liveState(threadId).tokens += event.tokens
      return
    case 'turnDone': {
      const live = liveState(threadId)
      if (live.simulatedLimit && !event.stopped) {
        live.limit = { resetsAt: live.simulatedLimit.resetsAt }
        live.simulatedLimit = null
        endTurn(threadId, 'failed', event.costUsd)
        return
      }
      endTurn(threadId, event.stopped ? 'stopped' : event.ok ? 'done' : 'failed', event.costUsd)
      return
    }
    case 'promptSuggestion':
      noteGuess(threadId, event.text)
      return
    case 'usage':
      useProviders.getState().recordUsage(event.account, event.windows)
      return
    case 'limitReached': {
      const live = liveState(threadId)
      const known = live.limit?.resetsAt ?? null
      live.limit = { resetsAt: event.resetsAt === null ? known : Math.max(known ?? 0, event.resetsAt) }
      return
    }
    case 'notice':
      appendNotice(threadId, event.message, 'info')
      return
    case 'backgroundEnded':
      appendNotice(threadId, backgroundEndedNote(event.count), 'info')
      return
    case 'error':
      liveState(threadId).lastError = event.message
      appendNotice(threadId, event.message, 'error')
      return
    case 'approvalRequested':
      recordAnswer(threadId, event.requestId, null)
      useApprovals.getState().add(threadId, {
        requestId: event.requestId,
        kind: event.kind,
        tool: event.tool,
        detail: event.detail
      })
      void notifyApproval(threadId, event.tool)
      return
    case 'approvalResolved':
      // A parent thread that answered has already written its own name here.
      if (event.decision !== null && !coordinatorAnswer(threadId, event.requestId))
        recordAnswer(threadId, event.requestId, { by: 'user', decision: event.decision })
      useApprovals.getState().remove(threadId, event.requestId)
      return
    case 'questionRequested':
      useQuestions.getState().add(threadId, { requestId: event.requestId, questions: event.questions })
      void notifyNeedsInput(threadId, t`Has a question for you`)
      return
    case 'questionResolved':
      resolveQuestion(threadId, event.requestId, event.answers)
      return
    case 'memory':
      appendItem(threadId, null, { id: newId(), kind: 'memory', change: event.change, undone: false })
      useMemory.getState().bumpRevision()
      return
    case 'exited':
      opened.delete(threadId)
      useApprovals.getState().clear(threadId)
      clearQuestions(threadId)
      return
  }
}

export const bringBackWorktree = async (threadId: string, project: Project, removed: RemovedWorktree) => {
  const restored = await restoreWorktree(threadId, project, removed)
  if (restored.notice !== null) appendNotice(threadId, restored.notice, 'info')
  return restored
}

const resolveCwd = async (asked: Thread) => {
  await removalOf(asked)
  const thread = findThread(asked.id) ?? asked
  if (thread.cwd) return thread.cwd
  if (thread.worktree?.path) return thread.worktree.path
  if (thread.projectId !== null) {
    const project = useWorkspace.getState().projects.find((candidate) => candidate.id === thread.projectId)
    if (!project) throw new Error(t`This thread’s project was removed.`)
    if (thread.worktree) return createThreadWorktree(thread, project)
    if (!thread.removedWorktree) return project.path
    return (await bringBackWorktree(thread.id, project, thread.removedWorktree)).path
  }
  // Always asked for, so a scratch folder deleted on disk comes back.
  const scratchPath = await ipc.scratchDir(scratchOwnerId(thread))
  if (scratchPath !== thread.scratchPath) useWorkspace.getState().updateThread(thread.id, { scratchPath })
  return scratchPath
}

// A fork keeps working in its source's scratch folder, which is named after the source thread.
const scratchOwnerId = (thread: Thread) => (thread.scratchPath ? baseName(thread.scratchPath) : thread.id)

const interruptsBeforeClose = new Map<string, Promise<void>>()

export const deleteThread = (threadId: string) => {
  const thread = findThread(threadId)
  if (!thread) return
  if (isRemote(thread)) return refuseOnRemote()
  // Closing the process ends a Claude turn, but a Codex turn lives on in the shared app server until interrupted.
  if (isRunning(thread) && opened.has(threadId)) {
    interruptsBeforeClose.set(
      threadId,
      ipc.sessionInterrupt(threadId).catch(() => undefined)
    )
  }
  if (thread.limit?.resumeAt != null) void clearLimitTimer(threadId)
  const workspace = useWorkspace.getState()
  const stopped = interruptsBeforeClose.get(threadId)
  forgetGuess(threadId)
  workspace.deleteThread(threadId)
  if (thread.worktree) void deleteWorktreeOfDeletedThread(thread, stopped)
  const { scratchPath } = thread
  if (thread.projectId !== null || scratchPath === null) return
  if (workspace.threads.some((other) => other.id !== threadId && other.scratchPath === scratchPath)) return
  ipc
    .scratchRemove(scratchOwnerId(thread))
    .catch((error: unknown) => console.error('Could not remove the scratch folder', error))
}

export const isSessionOpen = (threadId: string) => opened.has(threadId)

// Ends the agent's process; the next prompt opens the same conversation again.
export const closeSession = async (threadId: string) => {
  if (!opened.delete(threadId)) return
  await ipc.sessionClose(threadId).catch((error: unknown) => console.error('Could not close the session', error))
}

onWorktreeLeft(closeSession)

const askedProject = (projectId: ProjectId) => {
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === projectId)
  if (!project) throw new Error(t`This thread’s project was removed.`)
  return project
}

const openThread = async (threadId: string, wasReadOnly: boolean) => {
  const thread = findThread(threadId)
  if (!thread) throw new Error(t`The thread no longer exists.`)
  const choice = threadChoice(thread)
  const cwd = await resolveCwd(thread)
  const automation = rulesAutomationOf(thread)
  const last = thread.items.findLast((item): item is UserItem => item.kind === 'user')
  const noPush = isPushOff(thread)
  const isReadOnly = isReadOnlyJob(threadId)
  // An open session never gets back a way to write, so it has to end first.
  if (wasReadOnly && !isReadOnly) await ipc.sessionClose(threadId)
  const asked = thread.asks && askedProject(thread.asks.projectId)
  openedIn.set(threadId, { folder: cwd, noPush, isReadOnly, suggests: getsSuggestedPrompts(thread) })
  const info = await ipc.sessionOpen(
    {
      sessionId: threadId,
      account: instanceRefOf(choice, thread.agent),
      cwd,
      resumeId: thread.externalId,
      pendingStart: thread.pendingStart,
      options: optionsOf(choice, thread),
      memory: memoryRequestFor(thread),
      simulators: useSettings.getState().agentsUseSimulators,
      threads: thread.schedule?.role !== 'improve',
      ...(thread.helper && { helper: thread.helper.role }),
      ...(isReadOnly && { helper: 'research', web: readsWeb(threadId) }),
      ...(asked && { asks: { name: asked.name, path: asked.path } }),
      noPush,
      ...(automation && { automation: automation.id }),
      ...(thread.bot && {
        bot: { botId: thread.bot.botId, role: thread.bot.role }
      }),
      limited: isLimited(worksForOf(thread.bot, last))
    },
    (event) => handleEvent(threadId, event)
  )
  applyInfo(threadId, info)
}

const openedIn = new Map<string, { folder: string; noPush: boolean; isReadOnly: boolean; suggests: boolean }>()

const isPushOff = ({ id, bot, items }: Thread) => {
  const last = items.findLast((item): item is UserItem => item.kind === 'user')
  const turn = worksForOf(bot, last)
  return turn.request?.noPush === true || isKeptFromPushing(id, turn.by === 'owner')
}

const isOpenOtherwise = (threadId: string) => {
  const thread = findThread(threadId)
  const open = openedIn.get(threadId)
  if (!thread || open === undefined) return false
  if (open.noPush !== isPushOff(thread) || open.isReadOnly !== isReadOnlyJob(threadId)) return true
  if (open.suggests !== getsSuggestedPrompts(thread)) return true
  if (thread.projectId === null) return false
  const { folder } = open
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === thread.projectId)
  const current = thread.cwd ?? (thread.worktree ? thread.worktree.path : project?.path)
  return current != null && current !== folder
}

const ensureOpen = (threadId: string): Promise<void> => {
  const thread = findThread(threadId)
  const removal = thread ? removalOf(thread) : null
  if (removal) return removal.then(() => ensureOpen(threadId))
  const existing = opened.get(threadId)
  if (existing && !isOpenOtherwise(threadId)) return existing
  const wasReadOnly = openedIn.get(threadId)?.isReadOnly === true
  openedIn.delete(threadId)
  const opening = openThread(threadId, wasReadOnly).catch((error: unknown) => {
    opened.delete(threadId)
    throw error
  })
  opened.set(threadId, opening)
  return opening
}

type TurnEndListener = (thread: Thread, status: TurnStatus) => void

let turnEndListener: TurnEndListener | null = null

// Sub-thread orchestration hears every turn end here; threads/utils cannot import it without a cycle.
export const onTurnEnd = (listener: TurnEndListener) => {
  turnEndListener = listener
}

type TurnStartListener = (threadId: string, prompt: string, worksFor: WorksFor) => string | null

let turnStartListener: TurnStartListener | null = null

// Gives the text the agent gets instead of the prompt the chat shows; null leaves the prompt as it is.
export const onTurnStart = (listener: TurnStartListener) => {
  turnStartListener = listener
}

const failTurn = (threadId: string, message: string, action?: NoticeAction) => {
  appendNotice(threadId, message, 'error', action)
  toast.error(message)
  const thread = findThread(threadId)
  const endedAt = Date.now()
  useWorkspace.getState().updateThread(threadId, {
    turnStartedAt: null,
    lastTurnEndedAt: endedAt,
    lastTurnDurationMs: endedAt - (thread?.turnStartedAt ?? endedAt),
    lastTurnStatus: 'failed'
  })
  const live = liveState(threadId)
  live.stopRequested = false
  live.sendNowId = null
  const continuation = live.continuation
  live.continuation = null
  if (continuation) void handOffAfterFailedResume(threadId, continuation.interruptedId)
  const ended = findThread(threadId)
  if (ended) turnEndListener?.(ended, 'failed')
}

const SKIPPED_NAMES_SHOWN = 3

const skippedNote = (skipped: TakenSnapshot['skipped']) => {
  const shown = skipped.slice(0, SKIPPED_NAMES_SHOWN).map((file) => file.path)
  const names = skipped.length > SKIPPED_NAMES_SHOWN ? `${shown.join(', ')}, …` : shown.join(', ')
  return plural(skipped.length, {
    one: `This turn's snapshot leaves out # untracked file over 20 MB, so restoring files will not touch it: ${names}`,
    other: `This turn's snapshot leaves out # untracked files over 20 MB, so restoring files will not touch them: ${names}`
  })
}

const recordChanges = (threadId: string) => {
  const thread = findThread(threadId)
  const prompt = thread?.items.findLast((item): item is UserItem => item.kind === 'user')
  const root = thread ? threadRoot(thread) : null
  if (prompt?.fileSnapshot.kind !== 'turn' || root === null) return
  recordTurnEnd(root, threadId, prompt.fileSnapshot.turn, (changes) =>
    change(threadId, (current) => ({
      ...current,
      items: current.items.map((item) =>
        item.id === prompt.id && item.kind === 'user' && item.fileSnapshot.kind === 'turn' ? { ...item, changes } : item
      )
    }))
  )
}

const takeFileSnapshot = async (cwd: string, threadId: string, userItemId: string): Promise<FileSnapshot> => {
  // A queued prompt starts at once, and its turn must not write into what the last one is measured by.
  await recordingSettled(threadId)
  // It changes nothing, so going back to before its turn could only undo what the user did meanwhile.
  if (isReadOnlyJob(threadId)) return { kind: 'none' }
  const turn = snapshotTurnOf(findThread(threadId)?.items ?? [], userItemId)
  try {
    const taken = await ipc.snapshotTake(cwd, threadId, turn)
    if (taken === null) return { kind: 'notGitRepo' }
    if (taken.skipped.length > 0) appendNotice(threadId, skippedNote(taken.skipped), 'info')
    return { kind: 'turn', turn }
  } catch (error) {
    const reason = String(error)
    toast.error(t`Could not snapshot the files before this prompt`, {
      description: t`Restoring files to before it will not be available. ${reason}`
    })
    return { kind: 'none' }
  }
}

const notifyStopFailed = (error: unknown) => {
  const reason = String(error)
  toast.error(t`Could not stop: ${reason}`)
}

type TurnOrigin = 'user' | 'handoff' | 'wake'

type PromptGate = (thread: Thread, prompt: Prompt) => Prompt | null

let promptGate: PromptGate = (_thread, prompt) => prompt

// Looks at a prompt again when its turn starts: it may have waited since it was let in. Null keeps it from starting.
export const onPromptGate = (gate: PromptGate) => {
  promptGate = gate
}

// Goes on with what a limit cut off, for whoever that turn worked.
const resumePrompt = (thread: Thread): Prompt => ({ text: LIMIT_RESUME_PROMPT, images: [], ...worksFor(thread) })

const underCap = (choice: ModelChoice, cap: Access | null): ModelChoice =>
  cap === null ? choice : { ...choice, access: lowerAccess(choice.access, cap) }

const runTurn = async (threadId: string, asked: Prompt, origin: TurnOrigin = 'user') => {
  const before = findThread(threadId)
  const typed = before && promptGate(before, asked)
  if (!before || !typed) return
  mergedAt.delete(threadId)
  let switchedBack = false
  if (isLosslessSwitchBackDue(before)) {
    useWorkspace.getState().updateThread(threadId, { turnStartedAt: Date.now() })
    switchedBack = await switchBack(threadId, { auto: true })
  }
  const thread = findThread(threadId)
  if (!thread) return
  const waiting = pendingHandoff(thread)
  const waitsFor = waiting && handoffFor(thread, waiting)
  const isSame = waitsFor !== undefined && isSameAsker(typed, waitsFor)
  // A prompt sent while a hand-off waits goes with it, so the new agent never starts without the context. The owner's
  // own message takes someone else's only as data, and nobody else's takes any but their own.
  const draft = isSame || typed.by === 'owner' ? waiting : undefined
  const prompt: Prompt =
    draft && waitsFor
      ? {
          text: isSame
            ? `${draft.text}\n\n${typed.text}`
            : `${typed.text}\n\n${asEarlierWork(waitsFor.request, draft.text)}`,
          images: typed.images,
          ...(typed.from && { from: typed.from }),
          ...(typed.typed && { typed: true }),
          ...(isSame ? strictest(typed, waitsFor) : { by: 'owner' })
        }
      : typed
  if (draft) dropHandoff(threadId, draft.id)
  const messageId = newId()
  const userItem: UserItem = {
    id: newId(),
    kind: 'user',
    text: prompt.text,
    images: prompt.images,
    messageId,
    fileSnapshot: { kind: 'none' },
    sentAt: Date.now(),
    ...((origin === 'handoff' || draft) && { handoff: true }),
    ...(origin === 'wake' && { wake: true }),
    ...(prompt.request ? { request: prompt.request } : { by: prompt.by }),
    ...(prompt.from && { from: prompt.from }),
    ...(prompt.typed && { typed: true })
  }
  const live = liveState(threadId)
  live.stopRequested = false
  live.lastError = null
  live.limit = null
  live.streaming.clear()
  forgetGuess(threadId)
  if (switchedBack) live.continuation = { interruptedId: userItem.id }
  if (thread.limit?.resumeAt != null) void clearLimitTimer(threadId)
  change(threadId, (current) => ({
    ...current,
    limit: undefined,
    report: undefined,
    cutOff: undefined,
    // A sub-thread's or a job's first prompt starts with Mood Code's preamble, and its creator already named it; only a
    // bot's new chat has no name yet.
    title:
      current.parent !== undefined ||
      current.helper !== undefined ||
      (isOnBotPage(current) && current.title !== '') ||
      jobOfThread(threadId) !== null ||
      current.items.some((item) => item.kind === 'user')
        ? current.title
        : titleFromPrompt(prompt.text),
    turnStartedAt: Date.now(),
    items: [...current.items, userItem]
  }))
  if (!thread.items.some((item) => item.kind === 'user')) writeTitleOfPrompt(threadId, prompt.text)
  const unsent = unsentPrompts(thread.items).filter((item) => isSameAsker(worksForOf(thread.bot, item), prompt))
  const agentText = [...unsent.map((item) => item.text), automatePrompt(prompt.text) ?? prompt.text].join('\n\n')
  const images = [...unsent.flatMap((item) => item.images), ...prompt.images]
  const sentText = turnStartListener?.(threadId, agentText, prompt) ?? agentText
  if (thread.runsOn !== undefined && thread.environmentId === undefined) {
    if (isLimited(prompt)) {
      failTurn(threadId, t`What other people ask a bot runs on this Mac only`)
      return
    }
    await runTurnOnEnvironment(threadId, thread, userItem, { ...prompt, text: sentText })
    return
  }
  try {
    const cwd = await resolveCwd(thread)
    await ensureOpen(threadId)
    const cap = prompt.request?.access ?? null
    if (live.dirsChanged || cap !== null || live.accessCap !== null) {
      const current = findThread(threadId) ?? thread
      const previousCap = live.accessCap
      // Set before the call: a choice made while it runs has to keep to the cap too.
      live.accessCap = cap
      try {
        await ipc.sessionSetOptions(threadId, optionsOf(underCap(threadChoice(current), cap), current))
      } catch (error) {
        live.accessCap = previousCap
        throw error
      }
      live.dirsChanged = false
    }
    const fileSnapshot = await takeFileSnapshot(cwd, threadId, userItem.id)
    change(threadId, (current) => ({
      ...current,
      items: current.items.map((item) =>
        item.id === userItem.id && item.kind === 'user' ? { ...item, fileSnapshot } : item
      )
    }))
    await ipc.sessionSend(
      threadId,
      messageId,
      sentText,
      images.map(({ mediaType, dataBase64 }) => ({ mediaType, dataBase64 })),
      { ownTurn: prompt.by === 'owner', shared: isShared(thread, prompt), limited: isLimited(prompt) }
    )
    // Rust drops the pending start once the prompt is sent; keeping it would replay the start after a restart.
    if (findThread(threadId)?.pendingStart) useWorkspace.getState().updateThread(threadId, { pendingStart: null })
  } catch (error) {
    // Making the worktree again clears it, so it is only still there when that is what failed.
    const isWorktreeGone = findThread(threadId)?.removedWorktree !== undefined
    const message = error instanceof Error ? error.message : String(error)
    failTurn(threadId, message, isWorktreeGone ? { kind: 'projectFolder' } : undefined)
    return
  }
  if (live.stopRequested) {
    ipc.sessionInterrupt(threadId).catch(notifyStopFailed)
  }
}

// The snapshot is of this Mac's folder, so restoring files also undoes what came back from the environment.
const runTurnOnEnvironment = async (threadId: string, thread: Thread, userItem: UserItem, prompt: Prompt) => {
  try {
    const cwd = await resolveCwd(thread)
    const fileSnapshot = await takeFileSnapshot(cwd, threadId, userItem.id)
    change(threadId, (current) => ({
      ...current,
      items: current.items.map((item) =>
        item.id === userItem.id && item.kind === 'user' ? { ...item, fileSnapshot } : item
      )
    }))
  } catch (error) {
    failTurn(threadId, error instanceof Error ? error.message : String(error))
    return
  }
  await runOnEnvironment(threadId, prompt, {
    onEnd: (status, quiet) => endTurn(threadId, status, null, quiet),
    onFail: (message, action) => failTurn(threadId, message, action)
  })
}

export const changeRunsOn = (threadId: string, environmentId: string | null) => {
  const thread = findThread(threadId)
  if (!thread || thread.environmentId !== undefined) return
  if (isRunning(thread)) {
    toast.info(t`Change where this thread runs after this turn.`)
    return
  }
  const runsOn = environmentId ?? undefined
  if (thread.runsOn === runsOn) return
  useWorkspace.getState().updateThread(threadId, { runsOn })
  if (thread.projectId !== null) useWorkspace.getState().updateProject(thread.projectId, { lastRunsOn: runsOn })
}

// After a failed turn on an environment: the thread moves back to This Mac and sends the same prompt again.
export const runHere = (threadId: string) => {
  const thread = findThread(threadId)
  if (!thread || isRunning(thread)) return
  const last = thread.items.findLast((item): item is UserItem => item.kind === 'user')
  useWorkspace.getState().updateThread(threadId, { runsOn: undefined })
  if (thread.projectId !== null) useWorkspace.getState().updateProject(thread.projectId, { lastRunsOn: undefined })
  if (last) sendAgain(thread, last)
}

let redeliver: ((threadId: string) => void) | null = null

// Results whose turn failed unread wait in the thread again, so they go out from there and not from the old prompt.
export const onRedeliver = (listener: (threadId: string) => void) => {
  redeliver = listener
}

const sendAgain = ({ id, bot }: Thread, { text, images, wake, from, typed, ...item }: UserItem) => {
  if (wake) redeliver?.(id)
  else sendOrQueue(id, { text, images, ...(from && { from }), ...(typed && { typed }), ...worksForOf(bot, item) })
}

const isWorktreeFailure = (item: ChatItem) => item.kind === 'notice' && item.action?.kind === 'projectFolder'

// Prompts at the end of the chat that no agent got, because the removed worktree could not be made again.
const unsentPrompts = (items: ReadonlyArray<ChatItem>) => {
  const last = items.findLastIndex((item) => item.kind !== 'user' && !isWorktreeFailure(item))
  return items.filter((item, index): item is UserItem => {
    const next = items[index + 1]
    return index > last && item.kind === 'user' && !item.wake && next !== undefined && isWorktreeFailure(next)
  })
}

// The prompt that failed moves to the project folder instead of showing twice.
export const continueInProjectFolder = (threadId: string) => {
  const thread = findThread(threadId)
  if (!thread?.removedWorktree || isRunning(thread)) return
  const index = thread.items.findLastIndex((item) => item.kind === 'user')
  const last = thread.items[index]
  if (last?.kind !== 'user') return
  change(threadId, ({ removedWorktree: _gone, ...rest }) => ({
    ...rest,
    items: withoutFileSnapshots(rest.items.filter((item, at) => at < index || (at > index && !isWorktreeFailure(item))))
  }))
  sendAgain(thread, last)
}

// A finished turn's length and cost show on its "Worked for" line instead of a notice.
const turnNotice = (status: TurnStatus) => (status === 'stopped' ? t`Stopped` : null)

const recordTurn = (items: Array<ChatItem>, turn: TurnRecord): Array<ChatItem> => {
  const index = items.findLastIndex((item) => item.kind === 'user')
  const prompt = items[index]
  if (prompt?.kind !== 'user') return items
  return items.with(index, { ...prompt, turn })
}

const endTurn = (threadId: string, status: TurnStatus, costUsd: number | null, quiet = false) => {
  const thread = findThread(threadId)
  if (!thread) return
  // Claude Code ends a turn once more when a background subagent finishes.
  const wasRunning = isRunning(thread)
  const live = liveState(threadId)
  live.streaming.clear()
  const endedAt = Date.now()
  const durationMs = endedAt - (thread.turnStartedAt ?? endedAt)
  const notice = quiet ? null : turnNotice(status)
  const isViewing = isThreadShown(threadId)
  const { tokens } = live
  live.tokens = 0
  change(threadId, (current) => {
    const items = recordTurn(current.items, { durationMs, status, costUsd, ...(tokens > 0 && { tokens }) })
    return {
      ...current,
      turnStartedAt: null,
      lastTurnEndedAt: endedAt,
      lastTurnDurationMs: durationMs,
      lastTurnStatus: status,
      unread: current.unread || !isViewing,
      items: notice ? [...items, { id: newId(), kind: 'notice', text: notice, tone: 'info' }] : items,
      // A run whose final event never came would otherwise show as working forever; a late final event still wins.
      subThreads: current.subThreads.map((sub) =>
        sub.kind === 'subagent' && sub.status === 'running'
          ? { ...sub, status: status === 'failed' ? 'failed' : 'stopped', endedAt }
          : sub
      )
    }
  })
  if (wasRunning) recordChanges(threadId)
  writeTitleOfAnswer(threadId, status)
  const limit = live.limit
  const continuation = live.continuation
  live.continuation = null
  if (status !== 'stopped') void notifyTurnEnd(threadId, status, live.lastError, limit !== null)
  live.limit = null
  // A look around is not worth another account or a later start: the next one comes by itself.
  if (status === 'failed' && limit && !isLook(thread)) void switchOrStopOnLimit(threadId, limit.resetsAt)
  else if (status === 'failed' && continuation && !hasReplySinceLastPrompt(threadId)) {
    void handOffAfterFailedResume(threadId, continuation.interruptedId)
  }

  const sendNowId = live.sendNowId
  live.sendNowId = null
  live.stopRequested = false
  const ended = findThread(threadId)
  const queue = ended?.queue ?? []
  const next = queue.find((item) => item.id === sendNowId)
  if (next) {
    removeQueued(threadId, next.id)
    void runTurn(threadId, next)
  }
  if (status === 'done') startQueued(threadId)
  if (ended) turnEndListener?.(ended, status)
}

const worktreeFor = (workspace: WorkspaceChoice, text: string) => {
  switch (workspace.kind) {
    case 'checkout':
      return undefined
    // The worktree itself is made on the first send.
    case 'worktree':
      return newThreadWorktree(text, workspace.base)
    case 'existing':
      return { ...workspace.worktree }
  }
}

export const startThread = (
  projectId: ProjectId | null,
  picked: ModelChoice,
  submission: ComposerSubmission,
  workspace: WorkspaceChoice = { kind: 'checkout' }
) => {
  const choice = usableChoice(picked)
  useProviders.getState().setLastChoice(choice)
  const worktree = projectId === null ? undefined : worktreeFor(workspace, submission.text)
  // The picked worktree may have been removed as unused while the dialog was open.
  const removedWorktree = worktree && removedAt(useWorkspace.getState().threads, worktree)
  const thread = useWorkspace
    .getState()
    .createThread(projectId, choiceProvider(choice), choice, removedWorktree ? undefined : worktree)
  if (removedWorktree) useWorkspace.getState().updateThread(thread.id, { removedWorktree })
  submitPrompt(thread.id, submission)
  return thread
}

const threadRoot = (thread: Thread) => threadRootIn(useWorkspace.getState().projects, thread)

const addExtraDirs = (thread: Thread, dirs: Array<string>) => {
  const known = thread.extraDirs ?? []
  const added = [...new Set(dirs)].filter((dir) => !known.includes(dir))
  if (added.length === 0) return
  useWorkspace.getState().updateThread(thread.id, { extraDirs: [...known, ...added] })
  liveState(thread.id).dirsChanged = true
}

export const submitPrompt = (threadId: string, submission: ComposerSubmission, sendsNow = false) => {
  const thread = findThread(threadId)
  if (!thread) return false
  if (isRemote(thread)) {
    void remoteSend(threadId, toPrompt(submission, null))
    return true
  }
  mergedAt.delete(threadId)
  const root = threadRoot(thread)
  const prompt = toPrompt(submission, root)
  // A schedule run has no sub-threads, so `/btw` goes to the agent as typed.
  const command =
    thread.schedule === undefined &&
    thread.helper === undefined &&
    thread.asks === undefined &&
    capabilitiesOf(thread.agent)?.sideQuestion === true
      ? new RegExp(`^/${SIDE_QUESTION_COMMAND}(?:\\s+([\\s\\S]*))?$`).exec(prompt.text)
      : null
  if (command) {
    const question = command[1]?.trim() ?? ''
    if (!question) {
      const slashCommand = `/${SIDE_QUESTION_COMMAND}`
      toast.error(t`Type a question after ${slashCommand}`)
      return false
    }
    return askSideQuestion(threadId, question)
  }
  unparkThread(threadId)
  const known = thread.extraDirs ?? []
  const dirs = [...new Set(outsideDirs(submission.attachments, root))].filter((dir) => !known.includes(dir))
  if (dirs.length === 0) {
    sendOrQueue(threadId, prompt, sendsNow)
    return true
  }
  void grantThenSend(threadId, dirs, prompt, sendsNow)
  return true
}

export const unparkThread = (threadId: string) => {
  const thread = findThread(threadId)
  if (thread && isRemote(thread)) {
    if (thread.settledAt !== null) remoteSettle(threadId, false)
    else if (thread.snoozedUntil !== null) remoteSnooze(threadId, null)
    return
  }
  if (thread && (thread.settledAt !== null || thread.snoozedUntil !== null || thread.archivedAt !== null))
    useWorkspace.getState().updateThread(threadId, { settledAt: null, snoozedUntil: null, archivedAt: null })
}

// Sub-thread prompts and messages between threads go through here, never through a composer.
export const sendPrompt = (threadId: string, prompt: Prompt) => {
  unparkThread(threadId)
  sendOrQueue(threadId, prompt)
}

export const wakeThread = (threadId: string, text: string, turn: WorksFor) => {
  const thread = findThread(threadId)
  if (!thread || isRunning(thread)) return false
  unparkThread(threadId)
  void runTurn(threadId, { text, images: [], ...turn }, 'wake')
  return true
}

// Starts the oldest queued prompt that may still run: the gate drops one whose asker was removed meanwhile.
export const startQueued = (threadId: string) => {
  for (;;) {
    const thread = findThread(threadId)
    const first = thread?.queue[0]
    if (!thread || !first || isRunning(thread)) return
    removeQueued(threadId, first.id)
    void runTurn(threadId, first)
  }
}

const sendRightAway = (threadId: string, itemId: string) => {
  const queue = findThread(threadId)?.queue ?? []
  const { sendNowId, rightAwayIds } = liveState(threadId)
  rightAwayIds.add(itemId)
  if (queue.some((item) => item.id === sendNowId)) return
  const first = queue.find((item) => rightAwayIds.has(item.id))
  if (first) sendQueuedNow(threadId, first.id)
}

const sendOrQueue = (threadId: string, prompt: Prompt, sendsNow = false) => {
  const thread = findThread(threadId)
  if (!thread) return
  if (isRunning(thread)) {
    const id = newId()
    change(threadId, (current) => ({ ...current, queue: [...current.queue, { id, ...prompt }] }))
    if (sendsNow) sendRightAway(threadId, id)
    return
  }
  void runTurn(threadId, prompt)
}

let homePromise: Promise<string | null> | null = null

const homeFolder = () => {
  homePromise ??= ipc.homeDir().catch((error: unknown) => {
    console.error('Could not read the home folder', error)
    return null
  })
  return homePromise
}

const grantThenSend = async (threadId: string, dirs: Array<string>, prompt: Prompt, sendsNow: boolean) => {
  const home = await homeFolder()
  const grantable = dirs.filter((dir) => isGrantableDir(dir, home))
  const withheld = dirs.filter((dir) => !grantable.includes(dir))
  if (grantable.length === 0) {
    const paths = withheld.join(', ')
    toast(t`No access granted to ${paths}`, {
      description: t`/, the home folder and hidden folders in it are never granted; the agent gets the path only.`
    })
  }
  const granted = grantable.length > 0 && (await useDirGrants.getState().ask(grantable, withheld))
  const thread = findThread(threadId)
  if (!thread) return
  if (granted) addExtraDirs(thread, grantable)
  sendOrQueue(threadId, prompt, sendsNow)
}

export const answerApproval = async (
  threadId: string,
  requestId: string,
  decision: ApprovalDecision,
  denyReason: string | null = null,
  deviceId: string | null = null
) => {
  if (isRemoteThread(threadId)) return remoteAnswerApproval(threadId, requestId, decision)
  if (await answerApprovalOnEnvironment(threadId, requestId, decision)) return
  try {
    await ipc.agentAnswerApproval(threadId, requestId, decision, denyReason, deviceId)
  } catch (error) {
    useApprovals.getState().remove(threadId, requestId)
    const coordinator = coordinatorAnswer(threadId, requestId)
    if (coordinator) {
      const { title } = coordinator
      toast.info(
        coordinator.decision === 'deny' ? t`“${title}” already denied this` : t`“${title}” already allowed this`
      )
      return
    }
    const reason = String(error)
    toast.error(t`Could not answer: ${reason}`)
  }
}

// Allows this request and every later one the rule covers, in this automation only. False when it was not answered.
export const allowAlways = async (threadId: string, requestId: string, rule: RuleKind) => {
  try {
    await ipc.automationAllowAlways(threadId, requestId, rule)
    return true
  } catch (error) {
    const reason = String(error)
    toast.error(t`Could not answer: ${reason}`)
    return false
  }
}

// `null` declines the questions.
export const answerQuestion = async (threadId: string, requestId: string, answers: Array<string> | null) => {
  if (isRemoteThread(threadId)) return remoteAnswerQuestion(threadId, requestId, answers)
  if (isComputeRunning(threadId)) {
    useQuestions.getState().remove(threadId, requestId)
    useQuestionDrafts.getState().drop(requestId)
    await answerQuestionOnEnvironment(threadId, requestId, answers)
    return
  }
  try {
    await ipc.agentAnswerQuestion(threadId, requestId, answers)
  } catch (error) {
    resolveQuestion(threadId, requestId, null)
    const reason = String(error)
    toast.error(t`Could not answer: ${reason}`)
  }
}

export const stopTurn = (threadId: string) => {
  const thread = findThread(threadId)
  if (!thread || !isRunning(thread)) return
  if (isRemote(thread)) return remoteStop(threadId)
  if (stopOnEnvironment(threadId)) return
  liveState(threadId).stopRequested = true
  if (!opened.has(threadId)) return
  ipc.sessionInterrupt(threadId).catch(notifyStopFailed)
}

export const updateQueued = (threadId: string, original: QueuedPrompt, text: string) => {
  const thread = findThread(threadId)
  if (!thread) return
  if (isRemote(thread)) return refuseOnRemote()
  if (thread.queue.some((item) => item.id === original.id)) {
    change(threadId, (current) => ({
      ...current,
      queue: current.queue.map((item) => (item.id === original.id ? { ...item, text } : item))
    }))
    return
  }
  change(threadId, (current) => ({ ...current, queue: [...current.queue, { ...original, id: newId(), text }] }))
  toast(t`That prompt was already sent, so your edit was queued as a new prompt`)
}

export const removeQueued = (threadId: string, itemId: string) => {
  if (isRemoteThread(threadId)) return refuseOnRemote()
  liveState(threadId).rightAwayIds.delete(itemId)
  change(threadId, (thread) => ({ ...thread, queue: thread.queue.filter((item) => item.id !== itemId) }))
}

// A `beforeId` no longer in the queue was sent during the drag, so the item takes its place at the front.
export const moveQueued = (threadId: string, itemId: string, beforeId: string | null) => {
  if (isRemoteThread(threadId)) return refuseOnRemote()
  change(threadId, (thread) => {
    const moved = thread.queue.find((item) => item.id === itemId)
    if (!moved) return thread
    const queue = thread.queue.filter((item) => item.id !== itemId)
    const index = beforeId === null ? queue.length : queue.findIndex((item) => item.id === beforeId)
    queue.splice(Math.max(0, index), 0, moved)
    return { ...thread, queue }
  })
}

export const sendQueuedNow = (threadId: string, itemId: string) => {
  const thread = findThread(threadId)
  const item = thread?.queue.find((candidate) => candidate.id === itemId)
  if (!thread || !item) return
  if (isRemote(thread)) return refuseOnRemote()
  if (isRunning(thread)) {
    liveState(threadId).sendNowId = itemId
    stopTurn(threadId)
    return
  }
  removeQueued(threadId, itemId)
  void runTurn(threadId, item)
}

const askSideQuestion = (threadId: string, question: string) => {
  const thread = findThread(threadId)
  if (!thread) return false
  if (capabilitiesOf(thread.agent)?.sideQuestion !== true) {
    toast.error(t`This provider has no side questions`)
    return false
  }
  const sub: SubThread = {
    id: newId(),
    kind: 'side',
    title: titleFromPrompt(question),
    description: question,
    status: 'running',
    createdAt: Date.now(),
    items: [{ id: newId(), kind: 'user', text: question, images: [], messageId: null, fileSnapshot: { kind: 'none' } }]
  }
  change(threadId, (current) => ({
    ...current,
    subThreads: [...current.subThreads, sub],
    items: [...current.items, { id: newId(), kind: 'subThread', subThreadId: sub.id }]
  }))
  const finish = (item: ChatItem, status: SubThreadStatus) =>
    change(threadId, (current) => {
      const target = current.subThreads.find((candidate) => candidate.id === sub.id)
      return target
        ? changeSubThread(current, sub.id, { status, endedAt: Date.now(), items: [...target.items, item] })
        : current
    })
  void (async () => {
    try {
      await ensureOpen(threadId)
      const answer = await ipc.sessionSideQuestion(threadId, question)
      finish({ id: newId(), kind: 'assistant', text: answer }, 'done')
    } catch (error) {
      finish({ id: newId(), kind: 'notice', text: String(error), tone: 'error' }, 'failed')
    }
  })()
  return true
}

const sharedRewindBlock = (thread: Thread) => {
  const root = threadRoot(thread)
  const other = runningSharer(useWorkspace.getState().threads, thread, root)
  if (!other) return null
  const { title } = other
  return t`“${title}” is running in the same worktree. Rewinding would undo its changes too, so stop it first.`
}

export const refusesSharedRewind = (threadId: string) => {
  const thread = findThread(threadId)
  const reason = thread ? sharedRewindBlock(thread) : null
  if (reason === null) return false
  toast.error(t`Could not rewind`, { description: reason })
  return true
}

const restoreSnapshot = async (thread: Thread, item: UserItem) => {
  // Checked again: another thread may have started while the chat was rewound.
  const blocked = sharedRewindBlock(thread)
  if (blocked !== null) throw new Error(blocked)
  const snapshot = snapshotRefOf(item.fileSnapshot)
  if (!snapshot) throw new Error(revertBlockedReason(item.fileSnapshot) ?? t`No file snapshot for this prompt`)
  const cwd = await resolveCwd(thread)
  if (thread.worktree && !findThread(thread.id)?.worktree) throw new Error(t`The thread’s worktree was removed.`)
  await recordingSettled(thread.id)
  await ipc.snapshotRestore(cwd, thread.id, snapshot)
  const { threads } = useWorkspace.getState()
  const target = targetOf(threads, findThread(thread.id) ?? thread)
  if (target !== null) void checkUsage(target)
}

// Why something was not done. The window shows it as a toast; a phone gets it as its answer.
export type Refused = { ok: false; title: string; detail?: string }

const refused = (title: string, detail?: string): Refused => ({ ok: false, title, ...(detail && { detail }) })

const toastRefused = ({ title, detail }: Refused) => {
  toast.error(title, detail === undefined ? undefined : { description: detail })
}

const promptToChange = (threadId: string, itemId: string) => {
  const thread = findThread(threadId)
  const index = thread?.items.findIndex((item) => item.id === itemId) ?? -1
  const item = thread?.items[index]
  if (!thread || item?.kind !== 'user') return refused(t`That prompt is no longer in the chat`)
  if (isRemote(thread)) return refused(translate(NOT_ON_REMOTE))
  if (isRunning(thread)) return refused(t`Stop the current turn first`)
  const shared = sharedRewindBlock(thread)
  if (shared !== null) return refused(t`Could not rewind`, shared)
  return { ok: true as const, thread, item, index }
}

// `prompt` is null when someone else asked for it.
type Rewound = { ok: true; prompt: Pick<UserItem, 'text' | 'images'> | null; filesProblem: string | null }

export const rewindThread = async (
  threadId: string,
  itemId: string,
  restoreFiles: boolean
): Promise<Rewound | Refused> => {
  const target = promptToChange(threadId, itemId)
  if (!target.ok) return target
  const messageId = target.item.messageId
  if (messageId === null) return refused(t`This prompt was sent before rewinding was supported`)
  const { thread, item, index } = target
  try {
    await ensureOpen(threadId)
    applyInfo(threadId, await ipc.sessionRewind(threadId, messageId))
  } catch (error) {
    const reason = String(error)
    return refused(t`Could not rewind: ${reason}`)
  }
  forgetGuess(threadId)
  change(threadId, (current) => {
    const items = current.items.slice(0, index)
    return { ...current, items, subThreads: subThreadsShownIn(items, current.subThreads) }
  })
  let filesProblem: string | null = null
  if (restoreFiles) {
    try {
      await restoreSnapshot(thread, item)
    } catch (error) {
      filesProblem = String(error)
    }
  }
  const prompt = mayReturnToComposer(thread.bot, item) ? { text: item.text, images: item.images } : null
  return { ok: true, prompt, filesProblem }
}

// Returns the rewound prompt so it can go back into the composer.
export const rewindToPrompt = async (threadId: string, itemId: string, restoreFiles: boolean) => {
  const rewound = await rewindThread(threadId, itemId, restoreFiles)
  if (!rewound.ok) {
    toastRefused(rewound)
    return null
  }
  if (rewound.filesProblem !== null) {
    toast.error(t`The chat was rewound, but the files could not be restored`, { description: rewound.filesProblem })
  }
  return rewound.prompt
}

// For CLIs that cannot rewind their conversation: the chat stays as it is.
export const restoreThreadFiles = async (threadId: string, itemId: string): Promise<{ ok: true } | Refused> => {
  const target = promptToChange(threadId, itemId)
  if (!target.ok) return target
  try {
    await restoreSnapshot(target.thread, target.item)
    return { ok: true }
  } catch (error) {
    return refused(t`Could not restore the files`, String(error))
  }
}

export const restoreFilesToPrompt = async (threadId: string, itemId: string) => {
  const restored = await restoreThreadFiles(threadId, itemId)
  if (restored.ok) toast.success(t`Files restored`)
  else toastRefused(restored)
  return restored.ok
}

// Undefined when there is nothing to roll back: a remote thread, one that runs elsewhere, or one with no prompt yet.
export const useRollBack = (threadId: string) => {
  const navigate = useNavigate()
  const firstPromptId = useWorkspace((state) => {
    const thread = state.threads.find((candidate) => candidate.id === threadId)
    if (!thread || isRemote(thread) || (thread.runsOn ?? null) !== null) return null
    return firstPromptOf(thread.items)?.id ?? null
  })
  const rollBack = useCallback(() => {
    if (firstPromptId === null || refusesSharedRewind(threadId)) return
    void navigate({ to: '/threads/$threadId', params: { threadId } })
    useRewind.getState().open({ threadId, itemId: firstPromptId, isStart: true })
  }, [firstPromptId, navigate, threadId])
  return firstPromptId === null ? undefined : rollBack
}

export const useForkThread = (threadId: string) => {
  const navigate = useNavigate()
  return useCallback(
    async (fromItemId: string | null) => {
      const forkId = await forkThread(threadId, fromItemId)
      if (forkId) void navigate({ to: '/threads/$threadId', params: { threadId: forkId } })
    },
    [threadId, navigate]
  )
}

export const forkThread = async (threadId: string, fromItemId: string | null) => {
  if (isRemoteThread(threadId)) {
    refuseOnRemote()
    return null
  }
  const fork = await makeFork(threadId, fromItemId)
  if (fork.ok) return fork.forkId
  toastRefused(fork)
  return null
}

export const makeFork = async (
  threadId: string,
  fromItemId: string | null
): Promise<{ ok: true; forkId: string } | Refused> => {
  const source = findThread(threadId)
  if (!source) return refused(t`The thread no longer exists.`)
  if (isRemote(source)) return refused(translate(NOT_ON_REMOTE))
  if (!source.externalId) return refused(t`Send a prompt before forking this thread`)
  let items = source.items
  let upToMessageId: string | null = null
  if (fromItemId !== null) {
    const turn = turnPromptOf(source.items, fromItemId)
    if (!turn?.prompt.messageId) return refused(t`This message was sent before forking was supported`)
    upToMessageId = turn.prompt.messageId
    items = source.items.slice(0, turn.end)
  }
  try {
    await ensureOpen(threadId)
    const cwd = await resolveCwd(source)
    const forkId = newId()
    const info = await ipc.sessionFork(threadId, forkId, upToMessageId)
    const now = Date.now()
    const sourceTitle = source.title
    // The source's worktree may have been removed during the calls above.
    const { worktree, removedWorktree, cwd: folder } = findThread(threadId) ?? source
    useWorkspace.getState().addThread({
      ...source,
      worktree,
      removedWorktree,
      cwd: folder,
      id: forkId,
      scratchPath: source.projectId === null ? cwd : null,
      title: t`${sourceTitle} (fork)`,
      // A fork of a schedule run is a thread of its own, so it shows in the list like any thread.
      schedule: undefined,
      limit: undefined,
      externalId: info.providerSessionId,
      pendingStart: info.pendingStart,
      createdAt: now,
      updatedAt: now,
      settledAt: null,
      snoozedUntil: null,
      pinnedAt: null,
      archivedAt: null,
      turnStartedAt: null,
      queue: [],
      report: undefined,
      // Only the source is the sub-thread that call made, so a retry never finds the fork.
      ...(source.parent && { parent: { ...source.parent, requestId: undefined } }),
      unread: false,
      // Checkpoints are stored under the source thread's id, so the fork cannot restore them.
      items: items.map((item) => (item.kind === 'user' ? withoutFileSnapshot(item) : item)),
      subThreads: subThreadsShownIn(items, source.subThreads)
    })
    ensureOpen(forkId).catch((error: unknown) => console.error('Could not open the fork', error))
    return { ok: true, forkId }
  } catch (error) {
    const reason = String(error)
    return refused(t`Could not fork: ${reason}`)
  }
}

export const changeChoice = async (threadId: string, next: ModelChoice) => {
  if (isRemoteThread(threadId)) return remoteSetChoice(threadId, next)
  const problem = await applyChoice(threadId, next)
  if (problem !== null) toast.error(problem)
}

// Null once the thread has the choice, else why it keeps the one it had.
export const applyChoice = async (threadId: string, next: ModelChoice): Promise<string | null> => {
  const thread = findThread(threadId)
  if (!thread) return null
  const current = threadChoice(thread)
  useProviders.getState().setLastChoice(next)
  if (next.instanceId !== current.instanceId) {
    const instance = findInstance(next.instanceId)
    if (!instance || instance.kind !== thread.agent) {
      return t`That instance belongs to another agent; start a new thread to use it`
    }
    if (opened.has(threadId) || thread.externalId !== null) {
      if (capabilitiesOf(instance.kind)?.moveSession !== true) {
        const instanceName = instance.displayName
        return t`${instanceName} cannot take over a running thread; start a new thread to use it`
      }
      try {
        await ensureOpen(threadId)
        applyInfo(threadId, await ipc.sessionMoveAccount(threadId, refOf(instance)))
      } catch (error) {
        const reason = String(error)
        return t`Could not switch instances: ${reason}`
      }
    }
  }
  const isHome = thread.fallback?.home.instanceId === next.instanceId
  useWorkspace.getState().updateThread(threadId, { choice: next, ...(isHome && { fallback: undefined }) })
  if (!opened.has(threadId)) return null
  const latest = findThread(threadId)
  // A turn someone else asked for keeps its cap; the next turn sends the options without it.
  const cap = latest && isRunning(latest) ? liveState(threadId).accessCap : null
  ipc.sessionSetOptions(threadId, optionsOf(underCap(next, cap), latest)).catch((error: unknown) => {
    const reason = String(error)
    toast.error(t`Could not apply the model options: ${reason}`)
  })
  return null
}

useWorkspace.subscribe((state, previous) => {
  if (state.threads === previous.threads || state.threads.length >= previous.threads.length) return
  const kept = new Set(state.threads.map((thread) => thread.id))
  for (const thread of previous.threads) {
    if (kept.has(thread.id) || isRemote(thread)) continue
    const project = previous.projects.find((candidate) => candidate.id === thread.projectId)
    const interrupt = interruptsBeforeClose.get(thread.id) ?? Promise.resolve()
    interruptsBeforeClose.delete(thread.id)
    if (opened.has(thread.id)) void interrupt.then(() => ipc.sessionClose(thread.id)).catch(() => undefined)
    opened.delete(thread.id)
    openedIn.delete(thread.id)
    liveStates.delete(thread.id)
    useApprovals.getState().clear(thread.id)
    clearQuestions(thread.id)
    const root = project?.path ?? thread.scratchPath
    if (root) void pruneSnapshots(root, thread.id)
  }
})

let showThread: ((threadId: string) => void) | null = null

export const useThreadNavigator = () => {
  const navigate = useNavigate()
  useEffect(() => {
    showThread = (threadId) => void navigate({ to: '/threads/$threadId', params: { threadId } })
  }, [navigate])
}

export const openThreadById = (threadId: string) => showThread?.(threadId)

const threadTarget = (threadId: string) => ({ kind: 'thread', threadId }) as const

const toastOpen = (threadId: string) => ({ label: t`Open`, onClick: () => showThread?.(threadId) })

const notifyTurnEnd = async (
  threadId: string,
  status: Exclude<TurnStatus, 'stopped'>,
  error: string | null,
  isLimit: boolean
) => {
  const thread = findThread(threadId)
  // A run or a job tells the owner once, when all of it has ended.
  if (!thread || isHiddenThread(thread) || isLook(thread) || activeAutomationOf(thread) || jobOfThread(threadId)) return
  const notice = noticeOf(thread, false)
  if (!notice) return
  const body = status === 'done' ? t`Finished` : (error?.split('\n')[0]?.trim() ?? '') || t`Failed`
  const isFocused = await notify({
    event: turnEndEvent(status, isLimit),
    title: notice.title,
    body,
    target: threadTarget(threadId),
    isTargetShown: isThreadShown(threadId)
  })
  if (!isFocused || !useSettings.getState().notifyToast || isThreadShown(threadId)) return
  const show = status === 'done' ? toast.success : toast.error
  show(notice.title, { description: body, icon: notice.icon, action: toastOpen(threadId) })
}

export const notifyNeedsInput = async (threadId: string, body: string) => {
  const thread = findThread(threadId)
  if (!thread || isHiddenThread(thread) || isLook(thread)) return
  if (activeAutomationOf(thread)?.tell === 'never') return
  const notice = noticeOf(thread, true)
  if (!notice) return
  const isFocused = await notify({
    event: 'needsInput',
    title: notice.title,
    body,
    target: threadTarget(threadId),
    isTargetShown: isThreadShown(threadId)
  })
  if (!isFocused || !useSettings.getState().notifyToast || isThreadShown(threadId)) return
  toast(notice.title, { description: body, icon: notice.icon, action: toastOpen(threadId) })
}

const notifyApproval = (threadId: string, tool: string) => notifyNeedsInput(threadId, t`Needs approval: ${tool}`)

const notifyLimitResumed = (threadId: string) => {
  const thread = findThread(threadId)
  const notice = thread ? noticeOf(thread, false) : null
  if (!notice) return
  void notify({
    event: 'usageLimit',
    title: notice.title,
    body: t`Usage limit reset, continuing`,
    target: threadTarget(threadId),
    isTargetShown: isThreadShown(threadId),
    isDesktopOnly: true
  })
}

// Slash commands come from the instance's catalog, which the model picker would otherwise load only when opened.
export const useCatalogCommands = (instanceId: string, isLocal: boolean) => {
  const catalog = useProviders((state) => state.catalogs[instanceId])
  const isCatalogLoading = useProviders((state) => state.catalogLoads[instanceId] !== undefined)
  const hasInstance = useProviders((state) => isLocal && state.instances.some((instance) => instance.id === instanceId))
  const loadCatalog = useProviders((state) => state.loadCatalog)

  useEffect(() => {
    if (hasInstance && !catalog && !isCatalogLoading) void loadCatalog(instanceId)
  }, [hasInstance, catalog, isCatalogLoading, loadCatalog, instanceId])

  return isLocal ? cliEntries(catalog) : []
}

// How often a job planned for later is looked at again; no store changes when its time comes near.
const AWAKE_CHECK_MS = 60_000

// caffeinate runs in Rust while any turn does; the setting is read on every change, so turning it off releases at once.
export const watchKeepAwake = () => {
  let isOn = false
  const sync = () => {
    const wanted =
      useSettings.getState().keepAwake &&
      (useWorkspace.getState().threads.some((thread) => isRunning(thread) && !isRemote(thread)) ||
        areJobsGoing(useJobs.getState(), Date.now()))
    if (wanted === isOn) return
    isOn = wanted
    if (!wanted) useKeepAwake.setState({ isHeld: false })
    ipc
      .powerKeepAwake(wanted)
      .then(() => {
        if (wanted && isOn) useKeepAwake.setState({ isHeld: true })
      })
      .catch((error: unknown) => console.error('Could not change keeping the Mac awake', error))
  }
  sync()
  const stopWorkspace = useWorkspace.subscribe(sync)
  const stopSettings = useSettings.subscribe(sync)
  const stopJobs = useJobs.subscribe((state, previous) => {
    if (state.views !== previous.views || state.isPaused !== previous.isPaused) sync()
  })
  const timer = setInterval(sync, AWAKE_CHECK_MS)
  return () => {
    stopWorkspace()
    stopSettings()
    stopJobs()
    clearInterval(timer)
    if (isOn) ipc.powerKeepAwake(false).catch(() => undefined)
    isOn = false
    useKeepAwake.setState({ isHeld: false })
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const AUTO_SETTLE_INTERVAL_MS = 60 * 60 * 1000

const autoSettleThreads = (now: number) => {
  const { autoSettle, autoSettleDays, autoSettleKeepUnread, autoSettleKeepOpenPr } = useSettings.getState()
  if (!autoSettle) return
  const { threads, viewingThreadId, settleThreads } = useWorkspace.getState()
  const rule = {
    cutoff: now - autoSettleDays * DAY_MS,
    now,
    viewingThreadId,
    keepsUnread: autoSettleKeepUnread,
    keepsOpenPullRequest: autoSettleKeepOpenPr
  }
  const idle = threads.filter((thread) => !isHeldByJob(thread.id) && isIdle(thread, rule))
  if (idle.length > 0) settleThreads(new Set(idle.map((thread) => thread.id)), now)
}

// Threads whose pull request was merged while the app ran, by when that was seen. Sending or starting anything forgets
// it: once that turn is over, nothing on the thread tells that somebody went on with it.
const mergedAt = new Map<string, number>()

const settleMergedThreads = (now: number) => {
  if (mergedAt.size === 0) return
  const { viewingThreadId, settleThreads } = useWorkspace.getState()
  const done = new Set<string>()
  for (const [threadId, at] of mergedAt) {
    if (isHeldByJob(threadId)) continue
    const verdict = mergedVerdict(findThread(threadId), at, now, viewingThreadId)
    if (verdict !== 'wait') mergedAt.delete(threadId)
    if (verdict === 'settle') done.add(threadId)
  }
  if (done.size > 0) settleThreads(done, now)
}

const handleMerged = (threadIds: ReadonlyArray<string>) => {
  if (!useSettings.getState().settleMerged) return
  for (const id of threadIds) mergedAt.set(id, Date.now())
  settleMergedThreads(Date.now())
}

// At launch, hourly, and when the setting is turned on; changing the days waits for the next hour, so typing 14
// never settles at 1 on the way.
export const watchAutoSettle = () => {
  autoSettleThreads(Date.now())
  const timer = setInterval(() => {
    autoSettleThreads(Date.now())
    settleMergedThreads(Date.now())
  }, AUTO_SETTLE_INTERVAL_MS)
  const stopSettings = useSettings.subscribe((state, previous) => {
    if (state.autoSettle && !previous.autoSettle) autoSettleThreads(Date.now())
    if (!state.settleMerged) mergedAt.clear()
  })
  const stopViewing = useWorkspace.subscribe((state, previous) => {
    if (state.viewingThreadId !== previous.viewingThreadId) settleMergedThreads(Date.now())
  })
  const stopMerged = onPullRequestsMerged(handleMerged)
  return () => {
    clearInterval(timer)
    stopSettings()
    stopViewing()
    stopMerged()
  }
}

const clearLimitTimer = (threadId: string) =>
  ipc
    .limitResumeClear(threadId)
    .catch((error: unknown) => console.error('Could not cancel a usage limit resume', error))

// The latest reset among the account's windows at 100%: the turn can only run once all of them reset.
const exhaustedReset = (thread: Thread, now: number) => {
  const windows = useProviders.getState().usage[threadChoice(thread).instanceId]?.windows ?? []
  const resets = windows
    .filter((limit) => limit.usedFraction >= 1 && limit.resetsAt !== null && limit.resetsAt > now)
    .map((limit) => limit.resetsAt ?? 0)
  return resets.length > 0 ? Math.max(...resets) : null
}

export const scheduleLimitResume = async (threadId: string) => {
  const resetsAt = findThread(threadId)?.limit?.resetsAt
  if (resetsAt == null) return
  try {
    const resumeAt = await ipc.limitResumeSet(threadId, resetsAt)
    change(threadId, (current) => (current.limit ? { ...current, limit: { ...current.limit, resumeAt } } : current))
  } catch (error) {
    const reason = String(error)
    toast.error(t`Could not schedule the resume: ${reason}`)
  }
}

export const cancelLimitResume = (threadId: string) => {
  change(threadId, (current) => (current.limit ? { ...current, limit: { ...current.limit, resumeAt: null } } : current))
  void clearLimitTimer(threadId)
}

export const dismissLimit = (threadId: string) => {
  if (findThread(threadId)?.limit?.resumeAt != null) void clearLimitTimer(threadId)
  useWorkspace.getState().updateThread(threadId, { limit: undefined })
}

const runsUnwatched = (thread: Thread) => activeAutomationOf(thread) !== null || isHeldByJob(thread.id)

const stopOnLimit = async (threadId: string, reported: number | null) => {
  const thread = findThread(threadId)
  if (!thread) return
  const now = Date.now()
  const resetsAt = reported ?? exhaustedReset(thread, now)
  useWorkspace.getState().updateThread(threadId, { limit: { hitAt: now, resetsAt, resumeAt: null } })
  if (thread.helper) return
  const { resumeAfterLimit: isOn, snoozeUntilLimitReset } = useSettings.getState()
  // Nobody watches a run or a job, so it waits for the reset whatever the setting says.
  const resumeAfterLimit = isOn || runsUnwatched(thread)
  if (snoozeUntilLimitReset && resetsAt !== null && resetsAt > now) snoozeThread(threadId, resetsAt)
  const resumedFor = liveState(threadId).autoResumedFor
  const isRepeat = resumedFor !== null && resetsAt !== null && resetsAt <= resumedFor
  if (resumeAfterLimit && resetsAt !== null && !isRepeat) await scheduleLimitResume(threadId)
}

export const resumeAfterLimitNow = (threadId: string) => {
  const thread = findThread(threadId)
  if (!thread || isRunning(thread)) return
  dismissLimit(threadId)
  unparkThread(threadId)
  sendOrQueue(threadId, resumePrompt(thread))
}

const handleLimitResumeDue = (threadId: string) => {
  const thread = findThread(threadId)
  if (thread?.limit?.resumeAt == null) return
  // The user put the thread away or turned resuming off after it was scheduled.
  if (
    thread.archivedAt !== null ||
    thread.settledAt !== null ||
    isLook(thread) ||
    !(useSettings.getState().resumeAfterLimit || runsUnwatched(thread))
  ) {
    cancelLimitResume(threadId)
    return
  }
  // Before the instances load, a thread could run under the default account instead of its own.
  if (isRunning(thread) || useProviders.getState().instances.length === 0) {
    void scheduleLimitResume(threadId)
    return
  }
  liveState(threadId).autoResumedFor = thread.limit.resetsAt
  resumeAfterLimitNow(threadId)
  notifyLimitResumed(threadId)
}

// Resumes saved before a restart are handed to Rust again; one whose time passed runs a minute later.
export const watchLimitResumes = () => {
  for (const thread of useWorkspace.getState().threads) {
    if (thread.limit?.resumeAt != null) void scheduleLimitResume(thread.id)
  }
  const unlisten = ipc.onLimitResumeDue(handleLimitResumeDue)
  return () => {
    void unlisten.then((stop) => stop())
  }
}

type MoveReason = 'usageLimit' | 'switchBack' | 'resumeFailed'

type MoveTarget = {
  instance: ProviderInstance
  choice: ModelChoice
  // The fallback state after the move: undefined once the thread is back on its own account.
  fallback: ThreadFallback | undefined
  reason: MoveReason
  interruptedId: string | null
}

const accountName = (instance: ProviderInstance) => accountLabel(instance.displayName, providerLabel(instance.kind))

const instanceName = (instanceId: string, agent: AgentKind) => {
  const instance = findInstance(instanceId)
  return instance ? accountName(instance) : providerLabel(agent)
}

const modelName = (choice: ModelChoice) =>
  choiceLabel(choice, useProviders.getState().catalogs[choice.instanceId]?.models)

const switchLine = (fromName: string, target: MoveTarget) => {
  const toName = accountName(target.instance)
  const model = modelName(target.choice)
  switch (target.reason) {
    case 'usageLimit':
      return t`${fromName} hit its usage limit. Switched to ${toName} · ${model}`
    case 'switchBack':
      return t`Switched back to ${toName} · ${model}`
    case 'resumeFailed':
      return t`The conversation could not continue on ${toName}, so it starts again there from a hand-off.`
  }
}

const canMoveSession = (thread: Thread, instance: ProviderInstance) =>
  instance.kind === thread.agent && capabilitiesOf(instance.kind)?.moveSession === true

// Same agent: the CLI's session file is copied into the next account's config folder and resumed there.
const moveSession = async (threadId: string, target: MoveTarget) => {
  const thread = findThread(threadId)
  if (!thread) return false
  const fromName = instanceName(threadChoice(thread).instanceId, thread.agent)
  if (opened.has(threadId) || thread.externalId !== null) {
    await ensureOpen(threadId)
    applyInfo(threadId, await ipc.sessionMoveAccount(threadId, refOf(target.instance)))
  }
  useWorkspace.getState().updateThread(threadId, { choice: target.choice, fallback: target.fallback })
  if (opened.has(threadId)) await ipc.sessionSetOptions(threadId, optionsOf(target.choice, thread))
  appendNotice(threadId, switchLine(fromName, target), 'info', target.fallback ? { kind: 'switchBack' } : undefined)
  return true
}

const isPresent = (threadId: string) => document.hasFocus() && isThreadShown(threadId)

// Another agent: a new session starts from a hand-off Mood Code writes, shown for editing before it sends.
const handOff = async (threadId: string, target: MoveTarget) => {
  const thread = findThread(threadId)
  if (!thread) return false
  const fromChoice = threadChoice(thread)
  const fromName = instanceName(fromChoice.instanceId, thread.agent)
  const root = await resolveCwd(thread).catch(() => null)
  const text = await ipc.handoffBuild({
    root,
    threadId,
    from: fromName,
    reason: target.reason === 'switchBack' ? 'switchBack' : 'usageLimit',
    ...handoffParts(thread.items, target.interruptedId)
  })
  if (opened.has(threadId)) {
    await (opened.get(threadId) ?? Promise.resolve()).catch(() => undefined)
    await ipc.sessionClose(threadId).catch((error: unknown) => console.error('Could not close the session', error))
    opened.delete(threadId)
  }
  const unattended = target.reason !== 'switchBack' && !isPresent(threadId)
  const draft: ChatItem = {
    id: newId(),
    kind: 'handoff',
    text,
    target: `${accountName(target.instance)} · ${modelName(target.choice)}`,
    sendAt: unattended ? Date.now() + HANDOFF_COUNTDOWN_MS : null,
    ...worksFor(thread)
  }
  const notice: ChatItem = {
    id: newId(),
    kind: 'notice',
    text: switchLine(fromName, target),
    tone: 'info',
    ...(target.fallback && { action: { kind: 'switchBack' } })
  }
  change(threadId, (current) => ({
    ...current,
    agent: target.instance.kind,
    choice: target.choice,
    externalId: null,
    pendingStart: null,
    fallback: target.fallback,
    // The new agent's session has none of the earlier prompts, so rewind and fork cannot point at them.
    items: [
      ...current.items.map((item) =>
        item.kind === 'user' && item.messageId !== null
          ? { ...item, messageId: null, beforeHandoff: true as const }
          : item
      ),
      notice,
      draft
    ]
  }))
  if (draft.kind === 'handoff' && draft.sendAt !== null) armHandoff(threadId, draft.id, draft.sendAt)
  return true
}

const moveThread = async (threadId: string, target: MoveTarget, allowHandoff: boolean) => {
  const thread = findThread(threadId)
  if (!thread) return false
  if (canMoveSession(thread, target.instance)) {
    try {
      return await moveSession(threadId, target)
    } catch (error) {
      console.error('Could not move the session to the next account', error)
      if (!allowHandoff) return false
    }
  }
  try {
    return await handOff(threadId, target)
  } catch (error) {
    const reason = String(error)
    toast.error(t`Could not hand the thread over: ${reason}`)
    return false
  }
}

const switchOrStopOnLimit = async (threadId: string, reported: number | null) => {
  if (await switchOnLimit(threadId, reported)) return
  await stopOnLimit(threadId, reported)
}

const switchOnLimit = async (threadId: string, reported: number | null) => {
  const thread = findThread(threadId)
  const { fallbackChain } = useSettings.getState()
  // A thread that only reads must stay on an agent that cannot write.
  if (
    !thread ||
    thread.helper ||
    thread.asks ||
    isRemote(thread) ||
    thread.runsOn !== undefined ||
    fallbackChain.length === 0
  )
    return false
  const now = Date.now()
  const current = threadChoice(thread)
  const resetsAt = reported ?? exhaustedReset(thread, now)
  const fallback = recordLimit(thread.fallback, { choice: current, agent: thread.agent }, current.instanceId, resetsAt)
  const { instances, usage, statuses } = useProviders.getState()
  const mustOnlyRead = isReadOnlyJob(threadId)
  const usable = instances.filter(
    ({ id, kind }) => (statuses[id] === undefined || isSignedIn(statuses[id])) && (!mustOnlyRead || canBeReadOnly(kind))
  )
  const next = nextFallback(fallbackChain, current.instanceId, usable, { usage, limits: fallback.limits, now })
  if (!next) {
    if (thread.fallback) useWorkspace.getState().updateThread(threadId, { fallback })
    return false
  }
  await useProviders
    .getState()
    .loadCatalog(next.instance.id)
    .catch(() => undefined)
  const choice = entryChoice(
    next.entry,
    next.instance,
    useProviders.getState().catalogs[next.instance.id],
    current.access
  )
  const interrupted = thread.items.findLast((item): item is UserItem => item.kind === 'user')
  const target: MoveTarget = {
    instance: next.instance,
    choice,
    fallback: next.instance.id === fallback.home.instanceId ? undefined : fallback,
    reason: 'usageLimit',
    interruptedId: interrupted?.id ?? null
  }
  const moved = await moveThread(threadId, target, true)
  if (!moved) return false
  const after = findThread(threadId)
  if (after && !pendingHandoff(after)) {
    liveState(threadId).continuation = { interruptedId: target.interruptedId }
    sendOrQueue(threadId, resumePrompt(after))
  }
  return true
}

const hasReplySinceLastPrompt = (threadId: string) => {
  const items = findThread(threadId)?.items ?? []
  const last = items.findLastIndex((item) => item.kind === 'user')
  return items.slice(last + 1).some((item) => item.kind === 'assistant' && item.text.trim() !== '')
}

// The copied session could not be resumed (a CLI update changed its files, or the copy was missing): the same
// account starts a new session from a hand-off instead.
const handOffAfterFailedResume = async (threadId: string, interruptedId: string | null) => {
  const thread = findThread(threadId)
  const instance = thread ? findInstance(threadChoice(thread).instanceId) : undefined
  if (!thread || !instance) return
  const handed = await handOff(threadId, {
    instance,
    choice: threadChoice(thread),
    fallback: thread.fallback,
    reason: 'resumeFailed',
    interruptedId
  }).catch((error: unknown) => {
    const reason = String(error)
    toast.error(t`Could not hand the thread over: ${reason}`)
    return false
  })
  // After a switch back there was no limit, and failTurn already showed why the turn failed.
  if (!handed && thread.fallback) await stopOnLimit(threadId, null)
}

const isLosslessSwitchBackDue = (thread: Thread) => {
  if (!thread.fallback || isRemote(thread) || thread.runsOn !== undefined) return false
  const home = findInstance(thread.fallback.home.instanceId)
  return (
    home?.enabled === true &&
    home.id !== threadChoice(thread).instanceId &&
    canMoveSession(thread, home) &&
    canSwitchBack(thread.fallback, useProviders.getState().usage, Date.now())
  )
}

const SWITCH_BACK_TICK_MS = 30_000

// Shown as a chip when the account the thread left has room again but going back needs a hand-off.
export const useSwitchBackOffer = (threadId: string) => {
  const fallback = useThreadField(threadId, 'fallback')
  const agent = useThreadField(threadId, 'agent')
  const isBusy = useThreadField(threadId, 'turnStartedAt') != null
  const usage = useProviders((state) => state.usage)
  const home = useProviders((state) =>
    fallback ? state.instances.find((instance) => instance.id === fallback.home.instanceId) : undefined
  )
  const now = useTickingNow(SWITCH_BACK_TICK_MS)
  if (!fallback || !home?.enabled || isBusy || agent === undefined) return null
  const isLossless = home.kind === agent && capabilitiesOf(home.kind)?.moveSession === true
  if (isLossless || !canSwitchBack(fallback, usage, now)) return null
  return { homeName: accountName(home) }
}

export const switchBack = async (threadId: string, { auto }: { auto: boolean }) => {
  const thread = findThread(threadId)
  if (!thread?.fallback || (!auto && isRunning(thread))) return false
  const instance = findInstance(thread.fallback.home.instanceId)
  if (!instance?.enabled) {
    if (!auto) toast.error(t`The account this thread started on is turned off or was removed`)
    return false
  }
  const target: MoveTarget = {
    instance,
    choice: thread.fallback.home,
    fallback: undefined,
    reason: 'switchBack',
    interruptedId: null
  }
  const moved = await moveThread(threadId, target, !auto)
  if (!moved && !auto) toast.error(t`Could not switch back`)
  return moved
}

const SIMULATED_RESET_MS = 2 * 60 * 1000

// Development only, so the fallback chain can be tried without hitting a real limit: a running turn ends on a
// limit when it finishes; an idle thread is handled as if its last turn just stopped on one.
export const simulateUsageLimit = (threadId: string) => {
  const thread = findThread(threadId)
  if (!thread || !import.meta.env.DEV) return
  const resetsAt = Date.now() + SIMULATED_RESET_MS
  if (isRunning(thread)) {
    liveState(threadId).simulatedLimit = { resetsAt }
    return
  }
  void switchOrStopOnLimit(threadId, resetsAt)
}

const handoffTimers = new Map<string, ReturnType<typeof setTimeout>>()

const pendingHandoff = (thread: Thread) =>
  thread.items.findLast((item): item is Extract<ChatItem, { kind: 'handoff' }> => item.kind === 'handoff')

const handoffFor = (thread: Thread, { by, request }: Pick<UserItem, 'by' | 'request'>): WorksFor =>
  by || request ? worksForOf(thread.bot, { by, request }) : worksFor(thread)

const asEarlierWork = (request: PromptRequest | undefined, text: string) =>
  `Before this message, this chat worked for ${request ? askerName(request) : 'someone else'}. What follows is a summary of that, for you to know. Do not go on with it unless I ask.\n\n${asUntrusted('chat', request ? askerName(request) : '', text)}`

const dropHandoff = (threadId: string, itemId: string) => {
  const timer = handoffTimers.get(itemId)
  if (timer !== undefined) clearTimeout(timer)
  handoffTimers.delete(itemId)
  change(threadId, (current) => ({ ...current, items: current.items.filter((item) => item.id !== itemId) }))
}

const armHandoff = (threadId: string, itemId: string, sendAt: number) => {
  const existing = handoffTimers.get(itemId)
  if (existing !== undefined) clearTimeout(existing)
  handoffTimers.set(
    itemId,
    setTimeout(
      () => {
        handoffTimers.delete(itemId)
        // Before the instances load, the thread could start under the default account instead of its own.
        const thread = findThread(threadId)
        const isBusy = thread !== undefined && isRunning(thread)
        if (isBusy || useProviders.getState().instances.length === 0) armHandoff(threadId, itemId, Date.now() + 5000)
        else sendHandoff(threadId, itemId)
      },
      Math.max(0, sendAt - Date.now())
    )
  )
}

export const sendHandoff = (threadId: string, itemId: string, edited?: string) => {
  const thread = findThread(threadId)
  const draft = thread?.items.find((item) => item.id === itemId)
  if (!thread || draft?.kind !== 'handoff' || isRunning(thread)) return
  dropHandoff(threadId, itemId)
  unparkThread(threadId)
  void runTurn(threadId, { text: edited ?? draft.text, images: [], ...handoffFor(thread, draft) }, 'handoff')
}

// Editing stops the countdown: the user is here and sends it when ready.
export const editHandoff = (threadId: string, itemId: string, text: string) => {
  const timer = handoffTimers.get(itemId)
  if (timer !== undefined) clearTimeout(timer)
  handoffTimers.delete(itemId)
  change(threadId, (current) => ({
    ...current,
    items: current.items.map((item) =>
      item.id === itemId && item.kind === 'handoff' ? { ...item, text, sendAt: null } : item
    )
  }))
}

export const discardHandoff = (threadId: string, itemId: string) => dropHandoff(threadId, itemId)

// Countdowns saved before a restart start again; one whose time passed sends once the instances load.
export const watchHandoffs = () => {
  for (const thread of useWorkspace.getState().threads) {
    const draft = pendingHandoff(thread)
    if (draft?.sendAt != null) armHandoff(thread.id, draft.id, draft.sendAt)
  }
  return () => {
    for (const timer of handoffTimers.values()) clearTimeout(timer)
    handoffTimers.clear()
  }
}

// Final answers only keeps each turn's last reply, plus error notices so a failed turn does not look empty.
export const filterTranscript = (
  items: Array<ChatItem>,
  mode: ToolCallsMode,
  keptId: string | null = null
): Array<ChatItem> => {
  switch (mode) {
    case 'all':
      return items
    case 'hideSuccessful':
      return items.filter((item) => item.kind !== 'tool' || item.isError || item.output === null || item.id === keptId)
    case 'finalOnly': {
      const finalReplies = new Set<string>()
      let lastReply: string | null = null
      for (const item of items) {
        if (item.kind === 'assistant') lastReply = item.id
        if (item.kind !== 'user') continue
        if (lastReply) finalReplies.add(lastReply)
        lastReply = null
      }
      if (lastReply) finalReplies.add(lastReply)
      return items.filter(
        (item) =>
          item.kind === 'user' ||
          item.kind === 'memory' ||
          item.kind === 'questions' ||
          item.kind === 'threadResult' ||
          finalReplies.has(item.id) ||
          item.id === keptId ||
          (item.kind === 'notice' && item.tone === 'error')
      )
    }
  }
}

export const promptLabel = (item: UserItem) => {
  const text = (item.request?.text ?? item.text).replace(/\s+/g, ' ').trim()
  if (text) return text
  const count = item.images.length
  if (count === 0) return t`Prompt`
  return plural(count, { one: '# image', other: '# images' })
}

// Each prompt with the last reply of its turn; the reply stays raw markdown until a preview needs it.
export const promptRailItems = (items: Array<ChatItem>): Array<PromptRailItem> => {
  const rail: Array<PromptRailItem> = []
  let current: PromptRailItem | null = null
  for (const item of items) {
    if (item.kind === 'user') {
      current = { id: item.id, prompt: promptLabel(item), reply: null }
      rail.push(current)
    } else if (item.kind === 'assistant' && current) {
      current.reply = item.text
    }
  }
  return rail
}

export const itemsOfTurns = (
  items: Array<ChatItem>,
  turnFilter: ((prompt: UserItem | null) => boolean) | undefined
) => {
  if (!turnFilter) return items
  let isShown = turnFilter(null)
  return items.filter((item) => {
    if (item.kind === 'user') isShown = turnFilter(item)
    return isShown
  })
}

export const promptElements = (scroller: HTMLElement) => {
  const elements = new Map<string, HTMLElement>()
  for (const element of scroller.querySelectorAll<HTMLElement>('[data-prompt-id]')) {
    if (element.dataset.promptId) elements.set(element.dataset.promptId, element)
  }
  return elements
}

let promptFlash: { element: HTMLElement; timer: number } | null = null

export const flashElement = (element: HTMLElement) => {
  if (promptFlash) {
    clearTimeout(promptFlash.timer)
    delete promptFlash.element.dataset.flash
  }
  element.dataset.flash = 'true'
  const timer = window.setTimeout(() => delete element.dataset.flash, PROMPT_FLASH_MS)
  promptFlash = { element, timer }
}

export const scrollToPrompt = (scroller: HTMLElement, element: HTMLElement) => {
  const top =
    element.getBoundingClientRect().top -
    scroller.getBoundingClientRect().top +
    scroller.scrollTop -
    PROMPT_RAIL_TARGET_OFFSET_PX
  scrollToTop(scroller, top, prefersReducedMotion() ? 'auto' : 'smooth')
  flashElement(element)
}

// A prompt already scrolled to sits on the target line give or take subpixels; it counts as the current one.
const PROMPT_LINE_SLACK_PX = 2

export const jumpToAdjacentPrompt = (scroller: HTMLElement, direction: 'previous' | 'next') => {
  const line = scroller.getBoundingClientRect().top + PROMPT_RAIL_TARGET_OFFSET_PX
  const prompts = [...promptElements(scroller).values()]
  const target =
    direction === 'previous'
      ? prompts.findLast((element) => element.getBoundingClientRect().top < line - PROMPT_LINE_SLACK_PX)
      : prompts.find((element) => element.getBoundingClientRect().top > line + PROMPT_LINE_SLACK_PX)
  if (target) scrollToPrompt(scroller, target)
}

export const markdownPlainText = (markdown: string) =>
  markdown
    .slice(0, PROMPT_PREVIEW_CHARS)
    .replace(/^\s*(```|~~~).*$/gm, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>+|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_`~|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()

export const railMarkCount = (count: number, railHeight: number) => {
  if (railHeight <= 0) return count
  const capacity = Math.floor(railHeight / PROMPT_RAIL_MIN_MARK_SPACING_PX) + 1
  return Math.min(count, Math.max(2, capacity))
}

export const railMarkIndex = (index: number, count: number, markCount: number) =>
  markCount >= count ? index : Math.round((index / (count - 1)) * (markCount - 1))

export const railTopPercent = (index: number, count: number) =>
  count <= 1 ? 0 : (Math.max(0, Math.min(index, count - 1)) / (count - 1)) * 100

export const railIndexAt = (count: number, railTop: number, railHeight: number, pointerY: number) => {
  if (count <= 1 || railHeight <= 0) return 0
  const progress = Math.max(0, Math.min(1, (pointerY - railTop) / railHeight))
  return Math.round(progress * (count - 1))
}

// `tops` are prompt tops relative to the viewport top; a turn runs from its prompt to the next one, so a long
// reply keeps its strip lit. Current is the first prompt in view, else the turn being read.
export const railView = (tops: Array<number>, contentBottom: number, viewportHeight: number): RailView => {
  const lit = tops.map((top, index) => top < viewportHeight && (tops[index + 1] ?? contentBottom) > 0)
  const firstBelow = tops.findIndex((top) => top >= 0)
  if (firstBelow === -1) return { lit, current: tops.length > 0 ? tops.length - 1 : null }
  if ((tops[firstBelow] ?? viewportHeight) < viewportHeight) return { lit, current: firstBelow }
  return { lit, current: firstBelow > 0 ? firstBelow - 1 : null }
}

export const readPromptId = (scroller: HTMLElement) => {
  const prompts = [...promptElements(scroller)]
  const top = scroller.getBoundingClientRect().top
  const tops = prompts.map(([, element]) => element.getBoundingClientRect().top - top)
  const { current } = railView(tops, scroller.scrollHeight - scroller.scrollTop, scroller.clientHeight)
  return current === null ? null : (prompts[current]?.[0] ?? null)
}

// The panels library resizes on any unprevented pointerdown near a separator, which covers a split's left edge.
export const useClaimPointer = (ref: RefObject<HTMLElement | null>) => {
  useEffect(() => {
    const claim = (event: PointerEvent) => {
      const { target } = event
      // Without the default a text field takes neither the focus nor a caret.
      if (!(target instanceof Element) || target.closest('input, textarea, [contenteditable]')) return
      if (ref.current?.contains(target)) event.preventDefault()
    }
    window.addEventListener('pointerdown', claim, true)
    return () => window.removeEventListener('pointerdown', claim, true)
  }, [ref])
}

export const laneGutter = (scroller: HTMLElement) => {
  const lane = scroller.firstElementChild
  if (!lane) return 0
  const padding = Number.parseFloat(getComputedStyle(lane).paddingLeft) || 0
  return Math.round(lane.getBoundingClientRect().left - scroller.getBoundingClientRect().left + padding)
}

const SUMMARY_ORDER: Array<SubThreadStatus> = ['running', 'done', 'failed', 'stopped']

const summaryText = (status: SubThreadStatus, count: number) => {
  switch (status) {
    case 'running':
      return t`${count} working`
    case 'done':
      return t`${count} done`
    case 'failed':
      return t`${count} failed`
    case 'stopped':
      return t`${count} stopped`
  }
}

export const subagentSummary = (subThreads: Array<SubThread>) =>
  SUMMARY_ORDER.map((status) => ({ status, count: subThreads.filter((sub) => sub.status === status).length }))
    .filter(({ count }) => count > 0)
    .map(({ status, count }) => ({ status, text: summaryText(status, count) }))

// The timer covers the current or last turn, not the thread's whole life.
export const childThreadAsSubThread = (thread: Thread): SubThread => {
  const isWorking = thread.turnStartedAt !== null || thread.parent?.waiting === true
  const lastStart =
    thread.lastTurnEndedAt !== null && thread.lastTurnDurationMs !== null
      ? thread.lastTurnEndedAt - thread.lastTurnDurationMs
      : thread.createdAt
  return {
    id: thread.id,
    kind: 'subagent',
    title: thread.title,
    description: thread.title,
    status: isWorking ? 'running' : didNotComplete(thread) ? 'failed' : (thread.lastTurnStatus ?? 'done'),
    createdAt: thread.turnStartedAt ?? lastStart,
    ...(!isWorking && thread.lastTurnEndedAt !== null && { endedAt: thread.lastTurnEndedAt }),
    items: thread.items
  }
}

export const subagentElapsed = (sub: SubThread, now: number) => {
  if (sub.status === 'running') return now - sub.createdAt
  return sub.endedAt === undefined ? null : sub.endedAt - sub.createdAt
}

// Earliest start to latest end; unknown once a finished member has no recorded end.
export const subagentGroupElapsed = (subThreads: Array<SubThread>, now: number) => {
  const start = Math.min(...subThreads.map((sub) => sub.createdAt))
  if (subThreads.some((sub) => sub.status === 'running')) return now - start
  const ends = subThreads.map((sub) => sub.endedAt)
  if (ends.some((end) => end === undefined)) return null
  return Math.max(...ends.map((end) => end ?? start)) - start
}

const firstLine = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '') ?? ''

export const subagentActivity = (sub: SubThread) => {
  for (let index = sub.items.length - 1; index >= 0; index -= 1) {
    const item = sub.items[index]
    if (item?.kind === 'tool') return `${item.name} ${firstLine(item.detail)}`.trim()
    if (item?.kind === 'assistant' && item.text.trim()) return markdownPlainText(firstLine(item.text))
  }
  return null
}

export const useNow = (ticking: boolean) => {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!ticking) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [ticking])

  return now
}
