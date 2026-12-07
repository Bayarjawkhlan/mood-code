import { useNavigate } from '@tanstack/react-router'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import type { ComposerImage, ComposerSubmission, DictationState } from '@/features/composer/types'
import {
  attachmentMention,
  commandName,
  isGrantableDir,
  outsideDirs,
  replaceAttachmentTokens,
  useMicrophoneCapture,
  WHISPER_SAMPLE_RATE
} from '@/features/composer/utils'
import { baseName } from '@/features/files/utils'
import { memoryRequestFor } from '@/features/memory/utils'
import { capabilitiesOf, useProviders } from '@/features/models/store'
import type { InstanceUsage, ModelChoice } from '@/features/models/types'
import { defaultInstanceId, instanceIdKind, refOf } from '@/features/models/utils'
import { useSettings } from '@/features/settings/store'
import type { ToolCallsMode } from '@/features/settings/types'
import { commitInstanceOf, voiceLanguageTag } from '@/features/settings/utils'
import { isSessionShown } from '@/features/splits/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type {
  ChatItem,
  FileSnapshot,
  Project,
  ProjectId,
  Prompt,
  QueuedPrompt,
  Session,
  SubSession,
  SubSessionStatus,
  TurnStatus,
  UserItem
} from '@/features/workspace/types'
import {
  formatDuration,
  lastActivityAt,
  sessionBucket,
  snoozeSession,
  titleFromPrompt
} from '@/features/workspace/utils'
import {
  type AgentKind,
  type InstanceRef,
  type ApprovalDecision,
  ipc,
  type ProviderInstance,
  type SessionEvent,
  type SessionInfo,
  type SessionOptions
} from '@/lib/ipc'

import {
  DELTA_FLUSH_MS,
  LIMIT_RESUME_PROMPT,
  PROMPT_PREVIEW_CHARS,
  PROMPT_RAIL_MIN_MARK_SPACING_PX,
  SIDE_QUESTION_COMMAND
} from './constants'
import { useApprovals, useDirGrants } from './store'
import type { PromptRailItem, RailView, TranscriptRow } from './types'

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

// A disabled or deleted instance cannot start a session: its choice moves to an enabled instance, of the same kind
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
export const newSessionChoice = (): ModelChoice => {
  const lastChoice = useProviders.getState().lastChoice
  const { defaultAgent, access } = useSettings.getState()
  return usableChoice(lastChoice ? { ...lastChoice, access } : defaultChoice(defaultAgent))
}

export const isOutOfUsage = (usage: InstanceUsage | undefined, now: number) =>
  usage?.windows.some((limit) => limit.usedFraction >= 1 && (limit.resetsAt === null || limit.resetsAt > now)) === true

type FallbackSource = {
  instances: ReadonlyArray<ProviderInstance>
  usage: Record<string, InstanceUsage>
  fallbackInstance: string
  fallbackModel: string
}

export const usageFallback = (choice: ModelChoice, source: FallbackSource, now: number): ModelChoice | null => {
  const fallback = source.instances.find((instance) => instance.id === source.fallbackInstance && instance.enabled)
  if (!fallback || fallback.id === choice.instanceId) return null
  if (!isOutOfUsage(source.usage[choice.instanceId], now) || isOutOfUsage(source.usage[fallback.id], now)) return null
  const model = source.fallbackModel === '' ? null : source.fallbackModel
  return { ...choice, instanceId: fallback.id, model, effort: null, fast: false, ultracode: false }
}

export const sessionChoice = (session: Session) => session.choice ?? defaultChoice(session.agent)

// Falling back to the default config folder could run a deleted instance's session under another account.
const instanceRefOf = (choice: ModelChoice, agent: AgentKind): InstanceRef => {
  const instance = findInstance(choice.instanceId)
  if (instance) return refOf(instance)
  if (useProviders.getState().instances.length > 0) {
    throw new Error('The provider instance this session used was deleted. Pick another model to continue.')
  }
  return { provider: agent, configDir: null }
}

const optionsOf = (
  { model, effort, fast, ultracode, access }: ModelChoice,
  extraDirs: Array<string>
): SessionOptions => ({ model, effort, fast, ultracode, access, extraDirs })

export const isRunning = (session: Session) => session.turnStartedAt !== null

export const sessionRootIn = (projects: Array<Project>, session: Session) =>
  session.cwd ??
  (session.projectId === null
    ? session.scratchPath
    : (projects.find((project) => project.id === session.projectId)?.path ?? null))

// A branch switch changes the files under every session working in that folder, not only the one asking.
export const useIsFolderBusy = (root: string | null) =>
  useWorkspace(
    (state) =>
      root !== null &&
      state.sessions.some((session) => isRunning(session) && sessionRootIn(state.projects, session) === root)
  )

// The commands and skills the session's instance offers, for showing `/name` tokens as chips.
export const useSkillNames = (sessionId: string) => {
  const agent = useSessionField(sessionId, 'agent')
  const instanceId = useSessionField(sessionId, 'choice')?.instanceId ?? null
  const commands = useProviders((state) => (instanceId ? state.catalogs[instanceId]?.commands : undefined))
  const hasSideQuestion = useProviders(
    (state) => state.kinds.find((info) => info.kind === agent)?.capabilities.sideQuestion === true
  )
  return useMemo(
    () => new Set([...(hasSideQuestion ? [SIDE_QUESTION_COMMAND] : []), ...(commands ?? []).map(commandName)]),
    [hasSideQuestion, commands]
  )
}

export const useSessionField = <K extends keyof Session>(sessionId: string, key: K) =>
  useWorkspace((state) => state.sessions.find((session) => session.id === sessionId)?.[key])

export const useSessionPlacement = (sessionId: string) => {
  const pinnedAt = useSessionField(sessionId, 'pinnedAt') ?? null
  const settledAt = useSessionField(sessionId, 'settledAt') ?? null
  const archivedAt = useSessionField(sessionId, 'archivedAt') ?? null
  const turnStartedAt = useSessionField(sessionId, 'turnStartedAt') ?? null
  return {
    isPinned: pinnedAt !== null && settledAt === null && archivedAt === null,
    isArchived: archivedAt !== null,
    isRunning: turnStartedAt !== null
  }
}

export const promptHistory = (items: Array<ChatItem>) =>
  items.filter((item): item is UserItem => item.kind === 'user').map((item) => item.text)

export const revertBlockedReason = (snapshot: FileSnapshot) => {
  switch (snapshot.kind) {
    case 'taken':
      return null
    case 'notGitRepo':
      return 'This folder is not a git repository'
    case 'none':
      return 'No file snapshot for this prompt'
  }
}

export const toComposerImages = (prompt: Prompt): Array<ComposerImage> =>
  prompt.images.map((image) => ({
    ...image,
    id: newId(),
    previewUrl: `data:${image.mediaType};base64,${image.dataBase64}`
  }))

const toPrompt = (submission: ComposerSubmission, root: string | null): Prompt => ({
  text: replaceAttachmentTokens(submission.text, submission.attachments, (attachment) =>
    attachmentMention(attachment, root)
  ),
  images: submission.images.map(({ name, mediaType, dataBase64 }) => ({ name, mediaType, dataBase64 }))
})

// The prompt that owns the item: forking from a reply forks from the turn that produced it.
export const turnPromptOf = (items: Array<ChatItem>, itemId: string) => {
  const index = items.findIndex((item) => item.id === itemId)
  if (index === -1) return null
  const promptIndex = items.findLastIndex((item, position) => position <= index && item.kind === 'user')
  const prompt = items[promptIndex]
  if (prompt?.kind !== 'user') return null
  const next = items.findIndex((item, position) => position > promptIndex && item.kind === 'user')
  return { prompt, end: next === -1 ? items.length : next }
}

const subSessionsShownIn = (items: Array<ChatItem>, subSessions: Array<SubSession>) => {
  const cards = new Set(items.flatMap((item) => (item.kind === 'subSession' ? [item.subSessionId] : [])))
  return subSessions.filter((sub) => cards.has(sub.id))
}

type Target = string | null

const subSessionPlaceholder = (id: string): SubSession => ({
  id,
  kind: 'subagent',
  title: 'Subagent',
  description: '',
  status: 'running',
  createdAt: Date.now(),
  items: []
})

const changeItems = (session: Session, target: Target, change: (items: Array<ChatItem>) => Array<ChatItem>) => {
  if (target === null) return { ...session, items: change(session.items) }
  const exists = session.subSessions.some((sub) => sub.id === target)
  const subSessions = exists ? session.subSessions : [...session.subSessions, subSessionPlaceholder(target)]
  return {
    ...session,
    subSessions: subSessions.map((sub) => (sub.id === target ? { ...sub, items: change(sub.items) } : sub))
  }
}

const changeSubSession = (session: Session, id: string, patch: Partial<SubSession>) => ({
  ...session,
  subSessions: session.subSessions.map((sub) => (sub.id === id ? { ...sub, ...patch } : sub))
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

const findSession = (sessionId: string) => useWorkspace.getState().sessions.find((session) => session.id === sessionId)

const change = (sessionId: string, update: (session: Session) => Session) =>
  useWorkspace.getState().changeSession(sessionId, update)

// The pending start must be saved, so a restart rebuilds the same fork, rewind or fresh start.
const applyInfo = (sessionId: string, info: SessionInfo) => {
  const session = findSession(sessionId)
  if (!session) return
  const externalId = info.providerSessionId ?? session.externalId
  const samePending = JSON.stringify(info.pendingStart) === JSON.stringify(session.pendingStart)
  if (externalId === session.externalId && samePending) return
  useWorkspace.getState().updateSession(sessionId, { externalId, pendingStart: info.pendingStart })
}

type LiveState = {
  streaming: Map<string, string>
  deltas: Map<string, string>
  flushTimer: ReturnType<typeof setTimeout> | null
  lastError: string | null
  stopRequested: boolean
  sendNowId: string | null
  // Set when the running turn reported a usage limit; `resetsAt` null when the CLI gave no time.
  limit: { resetsAt: number | null } | null
  // The reset an automatic resume already waited for; another limit with no later reset waits for the user instead.
  autoResumedFor: number | null
  // New attached folders that the open CLI process has not been told about yet.
  dirsChanged: boolean
}

const opened = new Map<string, Promise<void>>()
const liveStates = new Map<string, LiveState>()

const liveState = (sessionId: string) => {
  let state = liveStates.get(sessionId)
  if (!state) {
    state = {
      streaming: new Map(),
      deltas: new Map(),
      flushTimer: null,
      lastError: null,
      stopRequested: false,
      sendNowId: null,
      limit: null,
      autoResumedFor: null,
      dirsChanged: false
    }
    liveStates.set(sessionId, state)
  }
  return state
}

const targetKey = (target: Target) => target ?? ''
const keyTarget = (key: string): Target => (key === '' ? null : key)

const appendStreamed = (sessionId: string, target: Target, text: string) => {
  const live = liveState(sessionId)
  const key = targetKey(target)
  const streamingId = live.streaming.get(key)
  change(sessionId, (session) =>
    changeItems(session, target, (items) => {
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

const flushDeltas = (sessionId: string) => {
  const live = liveStates.get(sessionId)
  if (!live) return
  if (live.flushTimer !== null) clearTimeout(live.flushTimer)
  live.flushTimer = null
  const pending = [...live.deltas]
  live.deltas.clear()
  for (const [key, text] of pending) appendStreamed(sessionId, keyTarget(key), text)
}

const queueDelta = (sessionId: string, target: Target, text: string) => {
  const live = liveState(sessionId)
  const key = targetKey(target)
  live.deltas.set(key, (live.deltas.get(key) ?? '') + text)
  live.flushTimer ??= setTimeout(() => flushDeltas(sessionId), DELTA_FLUSH_MS)
}

const finishText = (sessionId: string, target: Target, text: string) => {
  const live = liveState(sessionId)
  const key = targetKey(target)
  const streamingId = live.streaming.get(key)
  live.streaming.delete(key)
  change(sessionId, (session) =>
    changeItems(session, target, (items) => {
      if (streamingId && items.some((item) => item.id === streamingId)) {
        return items.map((item) => (item.id === streamingId && item.kind === 'assistant' ? { ...item, text } : item))
      }
      return text.trim() ? [...items, { id: newId(), kind: 'assistant', text }] : items
    })
  )
}

const appendItem = (sessionId: string, target: Target, item: ChatItem) =>
  change(sessionId, (session) => changeItems(session, target, (items) => [...items, item]))

const appendNotice = (sessionId: string, text: string, tone: 'info' | 'error') =>
  appendItem(sessionId, null, { id: newId(), kind: 'notice', text, tone })

const upsertSubagent = (sessionId: string, event: Extract<SessionEvent, { type: 'subagent' }>) =>
  change(sessionId, (session) => {
    const existing = session.subSessions.find((sub) => sub.id === event.id)
    if (existing) {
      return changeSubSession(session, event.id, {
        status: event.status,
        title: event.name || existing.title,
        description: event.description || existing.description,
        endedAt: event.status === 'running' ? undefined : (existing.endedAt ?? Date.now())
      })
    }
    const sub: SubSession = {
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
      ...session,
      subSessions: [...session.subSessions, sub],
      items: [...session.items, { id: newId(), kind: 'subSession', subSessionId: sub.id }]
    }
  })

const handleEvent = (sessionId: string, event: SessionEvent) => {
  if (event.type !== 'textDelta') flushDeltas(sessionId)
  const workspace = useWorkspace.getState()
  switch (event.type) {
    case 'started':
      workspace.updateSession(sessionId, { externalId: event.providerSessionId })
      return
    case 'textDelta':
      queueDelta(sessionId, event.parentToolUseId, event.text)
      return
    case 'text':
      finishText(sessionId, event.parentToolUseId, event.text)
      return
    case 'tool':
      liveState(sessionId).streaming.delete(targetKey(event.parentToolUseId))
      appendItem(sessionId, event.parentToolUseId, {
        id: newId(),
        kind: 'tool',
        toolId: event.id,
        name: event.name,
        detail: event.detail,
        output: null,
        isError: false
      })
      return
    case 'toolResult':
      change(sessionId, (session) => {
        const items = patchTool(session.items, event.id, event.output, event.isError)
        if (items) return { ...session, items }
        for (const sub of session.subSessions) {
          const subItems = patchTool(sub.items, event.id, event.output, event.isError)
          if (subItems) return changeSubSession(session, sub.id, { items: subItems })
        }
        return session
      })
      return
    case 'subagent':
      upsertSubagent(sessionId, event)
      return
    case 'turnDone':
      endTurn(sessionId, event.stopped ? 'stopped' : event.ok ? 'done' : 'failed', event.costUsd)
      return
    case 'usage':
      useProviders.getState().recordUsage(event.account, event.windows)
      return
    case 'limitReached': {
      const live = liveState(sessionId)
      const known = live.limit?.resetsAt ?? null
      live.limit = { resetsAt: event.resetsAt === null ? known : Math.max(known ?? 0, event.resetsAt) }
      return
    }
    case 'notice':
      appendNotice(sessionId, event.message, 'info')
      return
    case 'error':
      liveState(sessionId).lastError = event.message
      appendNotice(sessionId, event.message, 'error')
      return
    case 'approvalRequested':
      useApprovals.getState().add(sessionId, {
        requestId: event.requestId,
        kind: event.kind,
        tool: event.tool,
        detail: event.detail
      })
      void notifyApproval(sessionId, event.tool)
      return
    case 'approvalResolved':
      useApprovals.getState().remove(sessionId, event.requestId)
      return
    case 'memory':
      appendItem(sessionId, null, { id: newId(), kind: 'memory', change: event.change, undone: false })
      return
    case 'exited':
      opened.delete(sessionId)
      useApprovals.getState().clear(sessionId)
      return
  }
}

const resolveCwd = async (session: Session) => {
  if (session.cwd) return session.cwd
  if (session.projectId !== null) {
    const project = useWorkspace.getState().projects.find((candidate) => candidate.id === session.projectId)
    if (!project) throw new Error('This session’s project was removed.')
    return project.path
  }
  // Always asked for, so a scratch folder deleted on disk comes back.
  const scratchPath = await ipc.scratchDir(scratchOwnerId(session))
  if (scratchPath !== session.scratchPath) useWorkspace.getState().updateSession(session.id, { scratchPath })
  return scratchPath
}

// A fork keeps working in its source's scratch folder, which is named after the source session.
const scratchOwnerId = (session: Session) => (session.scratchPath ? baseName(session.scratchPath) : session.id)

const interruptsBeforeClose = new Map<string, Promise<void>>()

export const deleteSession = (sessionId: string) => {
  const session = findSession(sessionId)
  if (!session) return
  // Closing the process ends a Claude turn, but a Codex turn lives on in the shared app server until interrupted.
  if (isRunning(session) && opened.has(sessionId)) {
    interruptsBeforeClose.set(sessionId, ipc.sessionInterrupt(sessionId).catch(() => undefined))
  }
  if (session.limit?.resumeAt != null) void clearLimitTimer(sessionId)
  const workspace = useWorkspace.getState()
  workspace.deleteSession(sessionId)
  const { scratchPath } = session
  if (session.projectId !== null || scratchPath === null) return
  if (workspace.sessions.some((other) => other.id !== sessionId && other.scratchPath === scratchPath)) return
  ipc
    .scratchRemove(scratchOwnerId(session))
    .catch((error: unknown) => console.error('Could not remove the scratch folder', error))
}

const openSession = async (sessionId: string) => {
  const session = findSession(sessionId)
  if (!session) throw new Error('The session no longer exists.')
  const choice = sessionChoice(session)
  const info = await ipc.sessionOpen(
    {
      sessionId,
      account: instanceRefOf(choice, session.agent),
      cwd: await resolveCwd(session),
      resumeId: session.externalId,
      pendingStart: session.pendingStart,
      options: optionsOf(choice, session.extraDirs ?? []),
      memory: memoryRequestFor(session)
    },
    (event) => handleEvent(sessionId, event)
  )
  applyInfo(sessionId, info)
}

const ensureOpen = (sessionId: string) => {
  const existing = opened.get(sessionId)
  if (existing) return existing
  const opening = openSession(sessionId).catch((error: unknown) => {
    opened.delete(sessionId)
    throw error
  })
  opened.set(sessionId, opening)
  return opening
}

const failTurn = (sessionId: string, message: string) => {
  appendNotice(sessionId, message, 'error')
  toast.error(message)
  const session = findSession(sessionId)
  const endedAt = Date.now()
  useWorkspace.getState().updateSession(sessionId, {
    turnStartedAt: null,
    lastTurnEndedAt: endedAt,
    lastTurnDurationMs: endedAt - (session?.turnStartedAt ?? endedAt),
    lastTurnStatus: 'failed'
  })
  const live = liveState(sessionId)
  live.stopRequested = false
  live.sendNowId = null
}

const takeFileSnapshot = async (cwd: string, sessionId: string, turnId: string): Promise<FileSnapshot> => {
  try {
    const taken = await ipc.checkpointCreate(cwd, sessionId, turnId)
    return taken === null ? { kind: 'notGitRepo' } : { kind: 'taken', turnId }
  } catch (error) {
    toast.error('Could not snapshot the files before this prompt', {
      description: `"Revert files too" will not be available for it. ${String(error)}`
    })
    return { kind: 'none' }
  }
}

const runTurn = async (sessionId: string, prompt: Prompt) => {
  const session = findSession(sessionId)
  if (!session) return
  const messageId = newId()
  const userItem: UserItem = {
    id: newId(),
    kind: 'user',
    text: prompt.text,
    images: prompt.images,
    messageId,
    fileSnapshot: { kind: 'none' }
  }
  const live = liveState(sessionId)
  live.stopRequested = false
  live.lastError = null
  live.limit = null
  live.streaming.clear()
  if (session.limit?.resumeAt != null) clearLimitTimer(sessionId)
  change(sessionId, (current) => ({
    ...current,
    limit: undefined,
    title: current.items.some((item) => item.kind === 'user') ? current.title : titleFromPrompt(prompt.text),
    turnStartedAt: Date.now(),
    items: [...current.items, userItem]
  }))
  try {
    const cwd = await resolveCwd(session)
    await ensureOpen(sessionId)
    if (live.dirsChanged) {
      const current = findSession(sessionId) ?? session
      await ipc.sessionSetOptions(sessionId, optionsOf(sessionChoice(current), current.extraDirs ?? []))
      live.dirsChanged = false
    }
    const fileSnapshot = await takeFileSnapshot(cwd, sessionId, messageId)
    change(sessionId, (current) => ({
      ...current,
      items: current.items.map((item) =>
        item.id === userItem.id && item.kind === 'user' ? { ...item, fileSnapshot } : item
      )
    }))
    await ipc.sessionSend(
      sessionId,
      messageId,
      prompt.text,
      prompt.images.map(({ mediaType, dataBase64 }) => ({ mediaType, dataBase64 }))
    )
    // Rust drops the pending start once the prompt is sent; keeping it would replay the start after a restart.
    if (findSession(sessionId)?.pendingStart) useWorkspace.getState().updateSession(sessionId, { pendingStart: null })
  } catch (error) {
    failTurn(sessionId, error instanceof Error ? error.message : String(error))
    return
  }
  if (live.stopRequested) {
    ipc.sessionInterrupt(sessionId).catch((error: unknown) => toast.error(`Could not stop: ${String(error)}`))
  }
}

const turnNotice = (status: TurnStatus, durationMs: number, costUsd: number | null) => {
  switch (status) {
    case 'done':
      return costUsd === null
        ? `Worked ${formatDuration(durationMs)}`
        : `Worked ${formatDuration(durationMs)} · $${costUsd.toFixed(4)}`
    case 'stopped':
      return 'Stopped'
    case 'failed':
      return null
  }
}

const endTurn = (sessionId: string, status: TurnStatus, costUsd: number | null) => {
  const session = findSession(sessionId)
  if (!session) return
  const live = liveState(sessionId)
  live.streaming.clear()
  const endedAt = Date.now()
  const durationMs = endedAt - (session.turnStartedAt ?? endedAt)
  const notice = turnNotice(status, durationMs, costUsd)
  const isViewing = isSessionShown(sessionId)
  change(sessionId, (current) => ({
    ...current,
    turnStartedAt: null,
    lastTurnEndedAt: endedAt,
    lastTurnDurationMs: durationMs,
    lastTurnStatus: status,
    unread: current.unread || !isViewing,
    items: notice ? [...current.items, { id: newId(), kind: 'notice', text: notice, tone: 'info' }] : current.items,
    // A run whose final event never came would otherwise show as working forever; a late final event still wins.
    subSessions: current.subSessions.map((sub) =>
      sub.kind === 'subagent' && sub.status === 'running'
        ? { ...sub, status: status === 'failed' ? 'failed' : 'stopped', endedAt }
        : sub
    )
  }))
  if (status !== 'stopped') void notifyTurnEnd(sessionId, status, live.lastError)
  const limit = live.limit
  live.limit = null
  if (status === 'failed' && limit) void stopOnLimit(sessionId, limit.resetsAt)

  const sendNowId = live.sendNowId
  live.sendNowId = null
  live.stopRequested = false
  const queue = findSession(sessionId)?.queue ?? []
  const next = sendNowId ? queue.find((item) => item.id === sendNowId) : status === 'done' ? queue[0] : undefined
  if (next) {
    removeQueued(sessionId, next.id)
    void runTurn(sessionId, next)
  }
}

export const startSession = (projectId: ProjectId | null, picked: ModelChoice, submission: ComposerSubmission) => {
  const choice = usableChoice(picked)
  useProviders.getState().setLastChoice(choice)
  const session = useWorkspace.getState().createSession(projectId, choiceProvider(choice), choice)
  submitPrompt(session.id, submission)
  return session
}

const sessionRoot = (session: Session) => sessionRootIn(useWorkspace.getState().projects, session)

const addExtraDirs = (session: Session, dirs: Array<string>) => {
  const known = session.extraDirs ?? []
  const added = [...new Set(dirs)].filter((dir) => !known.includes(dir))
  if (added.length === 0) return
  useWorkspace.getState().updateSession(session.id, { extraDirs: [...known, ...added] })
  liveState(session.id).dirsChanged = true
}

export const submitPrompt = (sessionId: string, submission: ComposerSubmission) => {
  const session = findSession(sessionId)
  if (!session) return false
  const root = sessionRoot(session)
  const prompt = toPrompt(submission, root)
  const command =
    capabilitiesOf(session.agent)?.sideQuestion === true
      ? new RegExp(`^/${SIDE_QUESTION_COMMAND}(?:\\s+([\\s\\S]*))?$`).exec(prompt.text)
      : null
  if (command) {
    const question = command[1]?.trim() ?? ''
    if (!question) {
      toast.error(`Type a question after /${SIDE_QUESTION_COMMAND}`)
      return false
    }
    return askSideQuestion(sessionId, question)
  }
  unparkSession(sessionId)
  const known = session.extraDirs ?? []
  const dirs = [...new Set(outsideDirs(submission.attachments, root))].filter((dir) => !known.includes(dir))
  if (dirs.length === 0) {
    sendOrQueue(sessionId, prompt)
    return true
  }
  void grantThenSend(sessionId, dirs, prompt)
  return true
}

export const unparkSession = (sessionId: string) => {
  const session = findSession(sessionId)
  if (session && (session.settledAt !== null || session.snoozedUntil !== null || session.archivedAt !== null))
    useWorkspace.getState().updateSession(sessionId, { settledAt: null, snoozedUntil: null, archivedAt: null })
}

const sendOrQueue = (sessionId: string, prompt: Prompt) => {
  const session = findSession(sessionId)
  if (!session) return
  if (isRunning(session)) {
    change(sessionId, (current) => ({ ...current, queue: [...current.queue, { id: newId(), ...prompt }] }))
    return
  }
  void runTurn(sessionId, prompt)
}

let homePromise: Promise<string | null> | null = null

const homeFolder = () => {
  homePromise ??= ipc.homeDir().catch((error: unknown) => {
    console.error('Could not read the home folder', error)
    return null
  })
  return homePromise
}

const grantThenSend = async (sessionId: string, dirs: Array<string>, prompt: Prompt) => {
  const home = await homeFolder()
  const grantable = dirs.filter((dir) => isGrantableDir(dir, home))
  const withheld = dirs.filter((dir) => !grantable.includes(dir))
  if (grantable.length === 0) {
    toast(`No access granted to ${withheld.join(', ')}`, {
      description: '/, the home folder and hidden folders in it are never granted; the agent gets the path only.'
    })
  }
  const granted = grantable.length > 0 && (await useDirGrants.getState().ask(grantable, withheld))
  const session = findSession(sessionId)
  if (!session) return
  if (granted) addExtraDirs(session, grantable)
  sendOrQueue(sessionId, prompt)
}

export const answerApproval = async (sessionId: string, requestId: string, decision: ApprovalDecision) => {
  try {
    await ipc.agentAnswerApproval(sessionId, requestId, decision)
  } catch (error) {
    useApprovals.getState().remove(sessionId, requestId)
    toast.error(`Could not answer: ${String(error)}`)
  }
}

export const stopTurn = (sessionId: string) => {
  const session = findSession(sessionId)
  if (!session || !isRunning(session)) return
  liveState(sessionId).stopRequested = true
  if (!opened.has(sessionId)) return
  ipc.sessionInterrupt(sessionId).catch((error: unknown) => toast.error(`Could not stop: ${String(error)}`))
}

export const updateQueued = (sessionId: string, original: QueuedPrompt, text: string) => {
  const session = findSession(sessionId)
  if (!session) return
  if (session.queue.some((item) => item.id === original.id)) {
    change(sessionId, (current) => ({
      ...current,
      queue: current.queue.map((item) => (item.id === original.id ? { ...item, text } : item))
    }))
    return
  }
  change(sessionId, (current) => ({ ...current, queue: [...current.queue, { ...original, id: newId(), text }] }))
  toast('That prompt was already sent, so your edit was queued as a new prompt')
}

export const removeQueued = (sessionId: string, itemId: string) =>
  change(sessionId, (session) => ({ ...session, queue: session.queue.filter((item) => item.id !== itemId) }))

// A `beforeId` no longer in the queue was sent during the drag, so the item takes its place at the front.
export const moveQueued = (sessionId: string, itemId: string, beforeId: string | null) =>
  change(sessionId, (session) => {
    const moved = session.queue.find((item) => item.id === itemId)
    if (!moved) return session
    const queue = session.queue.filter((item) => item.id !== itemId)
    const index = beforeId === null ? queue.length : queue.findIndex((item) => item.id === beforeId)
    queue.splice(Math.max(0, index), 0, moved)
    return { ...session, queue }
  })

export const sendQueuedNow = (sessionId: string, itemId: string) => {
  const session = findSession(sessionId)
  const item = session?.queue.find((candidate) => candidate.id === itemId)
  if (!session || !item) return
  if (isRunning(session)) {
    liveState(sessionId).sendNowId = itemId
    stopTurn(sessionId)
    return
  }
  removeQueued(sessionId, itemId)
  void runTurn(sessionId, item)
}

const askSideQuestion = (sessionId: string, question: string) => {
  const session = findSession(sessionId)
  if (!session) return false
  if (capabilitiesOf(session.agent)?.sideQuestion !== true) {
    toast.error('This provider has no side questions')
    return false
  }
  const sub: SubSession = {
    id: newId(),
    kind: 'side',
    title: titleFromPrompt(question),
    description: question,
    status: 'running',
    createdAt: Date.now(),
    items: [{ id: newId(), kind: 'user', text: question, images: [], messageId: null, fileSnapshot: { kind: 'none' } }]
  }
  change(sessionId, (current) => ({
    ...current,
    subSessions: [...current.subSessions, sub],
    items: [...current.items, { id: newId(), kind: 'subSession', subSessionId: sub.id }]
  }))
  const finish = (item: ChatItem, status: SubSessionStatus) =>
    change(sessionId, (current) => {
      const target = current.subSessions.find((candidate) => candidate.id === sub.id)
      return target
        ? changeSubSession(current, sub.id, { status, endedAt: Date.now(), items: [...target.items, item] })
        : current
    })
  void (async () => {
    try {
      await ensureOpen(sessionId)
      const answer = await ipc.sessionSideQuestion(sessionId, question)
      finish({ id: newId(), kind: 'assistant', text: answer }, 'done')
    } catch (error) {
      finish({ id: newId(), kind: 'notice', text: String(error), tone: 'error' }, 'failed')
    }
  })()
  return true
}

export const editFromHere = async (sessionId: string, itemId: string, revertFiles: boolean) => {
  const session = findSession(sessionId)
  const index = session?.items.findIndex((item) => item.id === itemId) ?? -1
  const item = session?.items[index]
  if (!session || item?.kind !== 'user' || !item.messageId) return null
  if (isRunning(session)) {
    toast.error('Stop the current turn before editing')
    return null
  }
  try {
    await ensureOpen(sessionId)
    applyInfo(sessionId, await ipc.sessionRewind(sessionId, item.messageId))
  } catch (error) {
    toast.error(`Could not edit from here: ${String(error)}`)
    return null
  }
  change(sessionId, (current) => {
    const items = current.items.slice(0, index)
    return { ...current, items, subSessions: subSessionsShownIn(items, current.subSessions) }
  })
  if (revertFiles && item.fileSnapshot.kind === 'taken') {
    const { turnId } = item.fileSnapshot
    try {
      await ipc.checkpointRestore(await resolveCwd(session), sessionId, turnId)
    } catch (error) {
      toast.error('The chat was rewound, but the files could not be reverted', { description: String(error) })
    }
  }
  return { text: item.text, images: item.images }
}

export const forkSession = async (sessionId: string, fromItemId: string | null) => {
  const source = findSession(sessionId)
  if (!source) return null
  if (!source.externalId) {
    toast.error('Send a prompt before forking this session')
    return null
  }
  let items = source.items
  let upToMessageId: string | null = null
  if (fromItemId !== null) {
    const turn = turnPromptOf(source.items, fromItemId)
    if (!turn?.prompt.messageId) {
      toast.error('This message was sent before forking was supported')
      return null
    }
    upToMessageId = turn.prompt.messageId
    items = source.items.slice(0, turn.end)
  }
  try {
    await ensureOpen(sessionId)
    const cwd = await resolveCwd(source)
    const forkId = newId()
    const info = await ipc.sessionFork(sessionId, forkId, upToMessageId)
    const now = Date.now()
    useWorkspace.getState().addSession({
      ...source,
      id: forkId,
      scratchPath: source.projectId === null ? cwd : null,
      title: `${source.title} (fork)`,
      // A fork is neither a schedule run nor its chat, so it shows in the list like any session.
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
      unread: false,
      // Checkpoints are stored under the source session's id, so the fork cannot restore them.
      items: items.map((item) => (item.kind === 'user' ? { ...item, fileSnapshot: { kind: 'none' } } : item)),
      subSessions: subSessionsShownIn(items, source.subSessions)
    })
    ensureOpen(forkId).catch((error: unknown) => console.error('Could not open the fork', error))
    return forkId
  } catch (error) {
    toast.error(`Could not fork: ${String(error)}`)
    return null
  }
}

export const changeChoice = async (sessionId: string, next: ModelChoice) => {
  const session = findSession(sessionId)
  if (!session) return
  const current = sessionChoice(session)
  useProviders.getState().setLastChoice(next)
  if (next.instanceId !== current.instanceId) {
    const instance = findInstance(next.instanceId)
    if (!instance || instance.kind !== session.agent) {
      toast.error('That instance belongs to another agent; start a new session to use it')
      return
    }
    if (opened.has(sessionId) || session.externalId !== null) {
      if (capabilitiesOf(instance.kind)?.moveSession !== true) {
        toast.error(`${instance.displayName} cannot take over a running session; start a new session to use it`)
        return
      }
      try {
        await ensureOpen(sessionId)
        applyInfo(sessionId, await ipc.sessionMoveAccount(sessionId, refOf(instance)))
      } catch (error) {
        toast.error(`Could not switch instances: ${String(error)}`)
        return
      }
    }
  }
  useWorkspace.getState().updateSession(sessionId, { choice: next })
  if (!opened.has(sessionId)) return
  ipc
    .sessionSetOptions(sessionId, optionsOf(next, findSession(sessionId)?.extraDirs ?? []))
    .catch((error: unknown) => toast.error(`Could not apply the model options: ${String(error)}`))
}

useWorkspace.subscribe((state, previous) => {
  if (state.sessions === previous.sessions || state.sessions.length >= previous.sessions.length) return
  const kept = new Set(state.sessions.map((session) => session.id))
  for (const session of previous.sessions) {
    if (kept.has(session.id)) continue
    const project = previous.projects.find((candidate) => candidate.id === session.projectId)
    const interrupt = interruptsBeforeClose.get(session.id) ?? Promise.resolve()
    interruptsBeforeClose.delete(session.id)
    if (opened.has(session.id)) void interrupt.then(() => ipc.sessionClose(session.id)).catch(() => undefined)
    opened.delete(session.id)
    liveStates.delete(session.id)
    useApprovals.getState().clear(session.id)
    const root = project?.path ?? session.scratchPath
    if (root) void ipc.checkpointsPrune(root, session.id).catch(() => undefined)
  }
})

let showSession: ((sessionId: string) => void) | null = null

export const useSessionNavigator = () => {
  const navigate = useNavigate()
  useEffect(() => {
    showSession = (sessionId) => void navigate({ to: '/sessions/$sessionId', params: { sessionId } })
  }, [navigate])
}

let notificationPermission: Promise<boolean> | null = null

const canNotify = () => {
  notificationPermission ??= isPermissionGranted()
    .then(async (granted) => granted || (await requestPermission()) === 'granted')
    .catch((error: unknown) => {
      console.error('Could not ask for notification permission', error)
      return false
    })
  return notificationPermission
}

const isWindowFocused = () =>
  getCurrentWindow()
    .isFocused()
    .catch(() => document.hasFocus())

// Resolves to whether the window is focused, where the caller may show a toast as well.
const notifySystem = async (title: string, body: string) => {
  const { notifications } = useSettings.getState()
  const isFocused = await isWindowFocused()
  const wants = notifications === 'always' || (notifications === 'background' && !isFocused)
  if (wants && (await canNotify())) sendNotification({ title, body })
  return isFocused
}

const notifyTurnEnd = async (sessionId: string, status: Exclude<TurnStatus, 'stopped'>, error: string | null) => {
  const session = findSession(sessionId)
  if (!session) return
  const body = status === 'done' ? 'Finished' : (error?.split('\n')[0]?.trim() ?? '') || 'Failed'
  const isFocused = await notifySystem(session.title, body)
  if (!isFocused || !useSettings.getState().notifyToast || isSessionShown(sessionId)) return
  const show = status === 'done' ? toast.success : toast.error
  show(session.title, {
    description: body,
    action: { label: 'Open', onClick: () => showSession?.(sessionId) }
  })
}

const notifyApproval = async (sessionId: string, tool: string) => {
  const session = findSession(sessionId)
  if (!session) return
  const body = `Needs approval: ${tool}`
  const isFocused = await notifySystem(session.title, body)
  if (!isFocused || !useSettings.getState().notifyToast || isSessionShown(sessionId)) return
  toast(session.title, { description: body, action: { label: 'Open', onClick: () => showSession?.(sessionId) } })
}

const pcmToBase64 = (samples: Float32Array) => {
  const view = new DataView(new ArrayBuffer(samples.length * 2))
  samples.forEach((sample, index) => {
    const clamped = Math.max(-1, Math.min(1, sample))
    view.setInt16(index * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true)
  })
  const bytes = new Uint8Array(view.buffer)
  let binary = ''
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  }
  return btoa(binary)
}

export const useDictation = () => {
  const microphone = useMicrophoneCapture()

  const [state, setState] = useState<DictationState>('idle')
  const [progress, setProgress] = useState(0)

  const start = async () => {
    const status = await ipc.voiceModelStatus()
    if (!status.installed) {
      setState('downloading')
      setProgress(0)
      try {
        await ipc.voiceModelDownload(({ downloaded, total }) => setProgress(total > 0 ? downloaded / total : 0))
      } finally {
        setState('idle')
      }
      toast.success('Voice model ready. Click the microphone to dictate.')
      return
    }
    await microphone.start()
    setState('recording')
  }

  const stop = async () => {
    setState('transcribing')
    try {
      const samples = await microphone.stop()
      if (samples.length === 0) return ''
      return await ipc.voiceTranscribe(
        pcmToBase64(samples),
        WHISPER_SAMPLE_RATE,
        voiceLanguageTag(useSettings.getState().voiceLanguage)
      )
    } finally {
      setState('idle')
    }
  }

  return { state, progress, start, stop }
}

// caffeinate runs in Rust while any turn does; the setting is read on every change, so turning it off releases at once.
export const watchKeepAwake = () => {
  let isOn = false
  const sync = () => {
    const wanted = useSettings.getState().keepAwake && useWorkspace.getState().sessions.some(isRunning)
    if (wanted === isOn) return
    isOn = wanted
    ipc.powerKeepAwake(wanted).catch((error: unknown) => console.error('Could not change keeping the Mac awake', error))
  }
  sync()
  const stopWorkspace = useWorkspace.subscribe(sync)
  const stopSettings = useSettings.subscribe(sync)
  return () => {
    stopWorkspace()
    stopSettings()
    if (isOn) ipc.powerKeepAwake(false).catch(() => undefined)
    isOn = false
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const AUTO_SETTLE_INTERVAL_MS = 60 * 60 * 1000

// Snoozed sessions and the one on screen are left alone: the user already chose when to come back to them.
export const autoSettleSessions = (now: number) => {
  const { autoSettle, autoSettleDays, autoSettleKeepUnread } = useSettings.getState()
  if (!autoSettle) return
  const { sessions, viewingSessionId, settleSessions } = useWorkspace.getState()
  const cutoff = now - autoSettleDays * DAY_MS
  const idle = sessions.filter(
    (session) =>
      sessionBucket(session, now) === 'active' &&
      session.pinnedAt === null &&
      !(autoSettleKeepUnread && session.unread) &&
      !isRunning(session) &&
      session.id !== viewingSessionId &&
      lastActivityAt(session) < cutoff
  )
  if (idle.length > 0) settleSessions(new Set(idle.map((session) => session.id)), now)
}

// At launch, hourly, and when the setting is turned on; changing the days waits for the next hour, so typing 14
// never settles at 1 on the way.
export const watchAutoSettle = () => {
  autoSettleSessions(Date.now())
  const timer = setInterval(() => autoSettleSessions(Date.now()), AUTO_SETTLE_INTERVAL_MS)
  const stopSettings = useSettings.subscribe((state, previous) => {
    if (state.autoSettle && !previous.autoSettle) autoSettleSessions(Date.now())
  })
  return () => {
    clearInterval(timer)
    stopSettings()
  }
}

const clearLimitTimer = (sessionId: string) =>
  ipc
    .limitResumeClear(sessionId)
    .catch((error: unknown) => console.error('Could not cancel a usage limit resume', error))

// The latest reset among the account's windows at 100%: the turn can only run once all of them reset.
const exhaustedReset = (session: Session, now: number) => {
  const windows = useProviders.getState().usage[sessionChoice(session).instanceId]?.windows ?? []
  const resets = windows
    .filter((limit) => limit.usedFraction >= 1 && limit.resetsAt !== null && limit.resetsAt > now)
    .map((limit) => limit.resetsAt ?? 0)
  return resets.length > 0 ? Math.max(...resets) : null
}

export const scheduleLimitResume = async (sessionId: string) => {
  const resetsAt = findSession(sessionId)?.limit?.resetsAt
  if (resetsAt == null) return
  try {
    const resumeAt = await ipc.limitResumeSet(sessionId, resetsAt)
    change(sessionId, (current) => (current.limit ? { ...current, limit: { ...current.limit, resumeAt } } : current))
  } catch (error) {
    toast.error(`Could not schedule the resume: ${String(error)}`)
  }
}

export const cancelLimitResume = (sessionId: string) => {
  change(sessionId, (current) =>
    current.limit ? { ...current, limit: { ...current.limit, resumeAt: null } } : current
  )
  void clearLimitTimer(sessionId)
}

export const dismissLimit = (sessionId: string) => {
  if (findSession(sessionId)?.limit?.resumeAt != null) void clearLimitTimer(sessionId)
  useWorkspace.getState().updateSession(sessionId, { limit: undefined })
}

const stopOnLimit = async (sessionId: string, reported: number | null) => {
  const session = findSession(sessionId)
  if (!session) return
  const now = Date.now()
  const resetsAt = reported ?? exhaustedReset(session, now)
  useWorkspace.getState().updateSession(sessionId, { limit: { hitAt: now, resetsAt, resumeAt: null } })
  const { resumeAfterLimit, snoozeUntilLimitReset } = useSettings.getState()
  if (snoozeUntilLimitReset && resetsAt !== null && resetsAt > now) snoozeSession(sessionId, resetsAt)
  const resumedFor = liveState(sessionId).autoResumedFor
  const isRepeat = resumedFor !== null && resetsAt !== null && resetsAt <= resumedFor
  if (resumeAfterLimit && resetsAt !== null && !isRepeat) await scheduleLimitResume(sessionId)
}

export const resumeAfterLimitNow = (sessionId: string) => {
  const session = findSession(sessionId)
  if (!session || isRunning(session)) return
  dismissLimit(sessionId)
  unparkSession(sessionId)
  sendOrQueue(sessionId, { text: LIMIT_RESUME_PROMPT, images: [] })
}

const handleLimitResumeDue = (sessionId: string) => {
  const session = findSession(sessionId)
  if (session?.limit?.resumeAt == null) return
  // The user put the session away or turned resuming off after it was scheduled.
  if (session.archivedAt !== null || session.settledAt !== null || !useSettings.getState().resumeAfterLimit) {
    cancelLimitResume(sessionId)
    return
  }
  // Before the instances load, a session could run under the default account instead of its own.
  if (isRunning(session) || useProviders.getState().instances.length === 0) {
    void scheduleLimitResume(sessionId)
    return
  }
  liveState(sessionId).autoResumedFor = session.limit.resetsAt
  resumeAfterLimitNow(sessionId)
}

// Resumes saved before a restart are handed to Rust again; one whose time passed runs a minute later.
export const watchLimitResumes = () => {
  for (const session of useWorkspace.getState().sessions) {
    if (session.limit?.resumeAt != null) void scheduleLimitResume(session.id)
  }
  const unlisten = ipc.onLimitResumeDue(handleLimitResumeDue)
  return () => {
    void unlisten.then((stop) => stop())
  }
}

// Final answers only keeps each turn's last reply, plus error notices so a failed turn does not look empty.
export const filterTranscript = (items: Array<ChatItem>, mode: ToolCallsMode): Array<ChatItem> => {
  switch (mode) {
    case 'all':
      return items
    case 'hideSuccessful':
      return items.filter((item) => item.kind !== 'tool' || item.isError || item.output === null)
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
          finalReplies.has(item.id) ||
          (item.kind === 'notice' && item.tone === 'error')
      )
    }
  }
}

const promptLabel = (item: UserItem) => {
  const text = item.text.replace(/\s+/g, ' ').trim()
  if (text) return text
  if (item.images.length === 1) return 'Image'
  return item.images.length > 1 ? `${item.images.length} images` : 'Prompt'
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

export const transcriptRows = (items: Array<ChatItem>, subSessions: Array<SubSession>): Array<TranscriptRow> => {
  const byId = new Map(subSessions.map((sub) => [sub.id, sub]))
  const rows: Array<TranscriptRow> = []
  for (const item of items) {
    const subSession = item.kind === 'subSession' ? byId.get(item.subSessionId) : undefined
    const last = rows.at(-1)
    if (subSession?.kind === 'subagent' && last?.kind === 'subagents') {
      last.subSessions.push(subSession)
    } else if (subSession?.kind === 'subagent') {
      rows.push({ kind: 'subagents', id: item.id, subSessions: [subSession] })
    } else {
      rows.push({ kind: 'item', item, subSession })
    }
  }
  return rows
}

const SUMMARY_WORDS: Record<SubSessionStatus, string> = {
  running: 'working',
  done: 'done',
  failed: 'failed',
  stopped: 'stopped'
}

export const subagentSummary = (subSessions: Array<SubSession>) =>
  (Object.keys(SUMMARY_WORDS) as Array<SubSessionStatus>)
    .map((status) => ({ status, count: subSessions.filter((sub) => sub.status === status).length }))
    .filter(({ count }) => count > 0)
    .map(({ status, count }) => ({ status, text: `${count} ${SUMMARY_WORDS[status]}` }))

export const subagentElapsed = (sub: SubSession, now: number) => {
  if (sub.status === 'running') return now - sub.createdAt
  return sub.endedAt === undefined ? null : sub.endedAt - sub.createdAt
}

// Earliest start to latest end; unknown once a finished member has no recorded end.
export const subagentGroupElapsed = (subSessions: Array<SubSession>, now: number) => {
  const start = Math.min(...subSessions.map((sub) => sub.createdAt))
  if (subSessions.some((sub) => sub.status === 'running')) return now - start
  const ends = subSessions.map((sub) => sub.endedAt)
  if (ends.some((end) => end === undefined)) return null
  return Math.max(...ends.map((end) => end ?? start)) - start
}

const firstLine = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '') ?? ''

export const subagentActivity = (sub: SubSession) => {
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
