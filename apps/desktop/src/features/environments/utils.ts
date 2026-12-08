import { t } from '@lingui/core/macro'
import { useEffect } from 'react'
import { toast } from 'sonner'
import type { Command, CommandResult, DesktopPending, Event, Outcome } from '@mood-code/protocol'
import type { ModelChoice } from '@/features/models/types'
import { useApprovals, useQuestions } from '@/features/threads/store'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import { useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Project, Prompt, SubThread, Thread } from '@/features/workspace/types'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { ApprovalDecision, Environment, EnvironmentMessage, EnvironmentProbe, EnvironmentStatus } from '@/lib/ipc'
import { OMITTED_ITEM_ID, STATUS_LABELS } from './constants'
import { applyItemChange, mergeHead, parseRemoteKey, remoteKey, toLocalProject, toLocalThread } from './mirror'
import { useEnvironments } from './store'
import type { RemoteProviders } from './types'

const remoteIdOf = (key: string) => parseRemoteKey(key)?.id ?? key

export const isRemote = (value: { environmentId?: string } | null | undefined) => value?.environmentId !== undefined

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

export const isRemoteThread = (threadId: string) => isRemote(findThread(threadId))

const environmentById = (id: string) =>
  useEnvironments.getState().environments.find((environment) => environment.id === id) ?? null

const environmentName = (id: string) => environmentById(id)?.name ?? t`Remote environment`

export const withEnvironment = (
  name: string,
  environmentId: string | undefined,
  environments: ReadonlyArray<Environment>
) => {
  if (environmentId === undefined) return name
  const environment = environments.find((candidate) => candidate.id === environmentId)?.name ?? t`Remote environment`
  return `${name} · ${environment}`
}

export const remoteProjectGroups = (projects: ReadonlyArray<Project>, environments: ReadonlyArray<Environment>) =>
  environments
    .map((environment) => ({
      environment,
      projects: projects
        .filter((project) => project.environmentId === environment.id && project.archived !== true)
        .sort((a, b) => a.name.localeCompare(b.name))
    }))
    .filter((group) => group.projects.length > 0)

export const isConnected = (status: EnvironmentStatus | null | undefined) => status?.state === 'connected'

export const statusLabel = (status: EnvironmentStatus) => translate(STATUS_LABELS[status.state])

export const statusDetail = (status: EnvironmentStatus) => {
  switch (status.state) {
    case 'offline':
      return status.error
    case 'needsUpdate': {
      const { remoteVersion, localVersion } = status
      return t`It runs Mood Code ${remoteVersion}, this Mac ${localVersion}. Update the older one.`
    }
    case 'revoked':
      return t`The other computer revoked this Mac in Settings → Devices. Remove it and pair again.`
    case 'connected':
      return status.address
    case 'connecting':
      return null
  }
}

// Shown on things that only work on this Mac for now, such as forks, pins and queue edits.
export const refuseOnRemote = () => {
  toast.info(t`Not available on remote environments yet`)
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const resultOf = (outcome: Outcome, environmentId: string): CommandResult | null => {
  if (outcome.status === 'ok') return outcome.result
  const name = environmentName(environmentId)
  const message = outcome.error.message
  toast.error(t`${name}: ${message}`)
  return null
}

const requestEnvironment = async (environmentId: string, command: Command): Promise<CommandResult | null> => {
  try {
    return resultOf(await ipc.environmentRequest(environmentId, command), environmentId)
  } catch (error) {
    const name = environmentName(environmentId)
    const reason = errorText(error)
    toast.error(t`${name}: ${reason}`)
    return null
  }
}

const asThread = (value: unknown) => value as Thread

const asProject = (value: unknown) => value as Project

const omittedNotice = (environmentId: string, count: number): ChatItem => {
  const name = environmentName(environmentId)
  return { id: OMITTED_ITEM_ID, kind: 'notice', tone: 'info', text: t`${count} earlier items are only on ${name}.` }
}

const setEnvironmentThreads = (environmentId: string, threads: Array<Thread>) =>
  useWorkspace.setState((state) => {
    const existing = new Map(state.threads.map((thread) => [thread.id, thread]))
    const others = state.threads.filter((thread) => thread.environmentId !== environmentId)
    return { threads: [...others, ...threads.map((head) => mergeHead(head, existing.get(head.id)))] }
  })

const setEnvironmentProjects = (environmentId: string, projects: Array<Project>) =>
  useWorkspace.setState((state) => ({
    projects: [...state.projects.filter((project) => project.environmentId !== environmentId), ...projects]
  }))

const upsertThread = (thread: Thread) =>
  useWorkspace.setState((state) => {
    const at = state.threads.findIndex((candidate) => candidate.id === thread.id)
    if (at < 0) return { threads: [thread, ...state.threads] }
    const threads = [...state.threads]
    threads[at] = thread
    return { threads }
  })

const changeThread = (threadId: string, change: (thread: Thread) => Thread) =>
  useWorkspace.setState((state) => ({
    threads: state.threads.map((thread) => (thread.id === threadId ? change(thread) : thread))
  }))

const setPending = (environmentId: string, pending: DesktopPending) => {
  const id = remoteKey(environmentId, pending.threadId)
  const approvals = pending.approvals as Array<PendingApproval>
  const questions = pending.questions as Array<PendingQuestion>
  useApprovals.setState((state) => ({ byThread: { ...state.byThread, [id]: approvals } }))
  useQuestions.setState((state) => ({ byThread: { ...state.byThread, [id]: questions } }))
}

const clearPending = (environmentId: string) => {
  const keep = <T>(byThread: Record<string, T>) =>
    Object.fromEntries(Object.entries(byThread).filter(([id]) => parseRemoteKey(id)?.environmentId !== environmentId))
  useApprovals.setState((state) => ({ byThread: keep(state.byThread) }))
  useQuestions.setState((state) => ({ byThread: keep(state.byThread) }))
}

const watchCounts = new Map<string, number>()

const fetchThread = async (threadId: string) => {
  const key = parseRemoteKey(threadId)
  if (!key) return
  const result = await requestEnvironment(key.environmentId, { type: 'desktopThread', threadId: key.id })
  if (result?.type !== 'desktopThread') return
  const thread = toLocalThread(key.environmentId, asThread(result.thread))
  const items = result.omitted > 0 ? [omittedNotice(key.environmentId, result.omitted), ...thread.items] : thread.items
  upsertThread({ ...thread, items })
}

const watchRemote = async (threadId: string) => {
  const key = parseRemoteKey(threadId)
  if (!key) return
  const watched = await requestEnvironment(key.environmentId, { type: 'watchThread', threadId: key.id })
  if (watched) await fetchThread(threadId)
}

// Kept per thread, so two splits showing one remote thread watch it once and the last to close unwatches it.
const retain = (threadId: string) => {
  const count = watchCounts.get(threadId) ?? 0
  watchCounts.set(threadId, count + 1)
  const key = parseRemoteKey(threadId)
  if (count === 0 && key && isConnected(environmentById(key.environmentId)?.status)) void watchRemote(threadId)
}

const release = (threadId: string) => {
  const count = (watchCounts.get(threadId) ?? 1) - 1
  if (count > 0) {
    watchCounts.set(threadId, count)
    return
  }
  watchCounts.delete(threadId)
  const key = parseRemoteKey(threadId)
  if (key && isConnected(environmentById(key.environmentId)?.status)) {
    void ipc.environmentRequest(key.environmentId, { type: 'unwatchThread', threadId: key.id }).catch(() => undefined)
  }
}

export const useRemoteThread = (threadId: string, environmentId: string | undefined) => {
  useEffect(() => {
    if (environmentId === undefined) return
    retain(threadId)
    return () => release(threadId)
  }, [threadId, environmentId])
}

const sync = async (environmentId: string) => {
  const result = await requestEnvironment(environmentId, { type: 'desktopSync' })
  if (result?.type !== 'desktopSync') return
  setEnvironmentProjects(
    environmentId,
    result.projects.map((project) => toLocalProject(environmentId, asProject(project)))
  )
  setEnvironmentThreads(
    environmentId,
    result.threads.map((thread) => toLocalThread(environmentId, asThread(thread)))
  )
  clearPending(environmentId)
  for (const pending of result.pending) setPending(environmentId, pending)
  useEnvironments.getState().setProviders(environmentId, result.providers as RemoteProviders)
  for (const threadId of watchCounts.keys()) {
    if (parseRemoteKey(threadId)?.environmentId === environmentId) void watchRemote(threadId)
  }
}

const applyItems = (environmentId: string, event: Extract<Event, { type: 'desktopItems' }>) => {
  const threadId = remoteKey(environmentId, event.threadId)
  if (event.reset) {
    void fetchThread(threadId)
    return
  }
  const items = event.items as Array<ChatItem>
  const subThreadId = event.subThreadId ?? null
  changeThread(threadId, (thread) =>
    subThreadId === null
      ? { ...thread, items: applyItemChange(thread.items, items, event.removed) }
      : {
          ...thread,
          subThreads: thread.subThreads.map((sub): SubThread =>
            sub.id === subThreadId ? { ...sub, items: applyItemChange(sub.items, items, event.removed) } : sub
          )
        }
  )
}

const applyEvent = (environmentId: string, event: Event) => {
  switch (event.type) {
    case 'desktopThreadChanged': {
      const head = toLocalThread(environmentId, asThread(event.thread))
      upsertThread(mergeHead(head, findThread(head.id)))
      return
    }
    case 'desktopThreadRemoved':
      useWorkspace.getState().deleteThread(remoteKey(environmentId, event.threadId))
      return
    case 'desktopItems':
      applyItems(environmentId, event)
      return
    case 'desktopPending':
      setPending(environmentId, event.pending)
      return
    case 'desktopProjects':
      setEnvironmentProjects(
        environmentId,
        event.projects.map((project) => toLocalProject(environmentId, asProject(project)))
      )
      return
    case 'desktopProviders':
      useEnvironments.getState().setProviders(environmentId, event.providers as RemoteProviders)
      return
    default:
      return
  }
}

const handleMessage = (message: EnvironmentMessage) => {
  switch (message.type) {
    case 'listed':
      useEnvironments.getState().setEnvironments(message.environments)
      forgetRemoved(message.environments)
      return
    case 'status': {
      const before = environmentById(message.id)?.status
      useEnvironments.getState().setStatus(message.id, message.status)
      if (message.status.state === 'connected' && !isConnected(before)) void sync(message.id)
      return
    }
    case 'event':
      applyEvent(message.id, message.event)
      return
  }
}

// A removed environment takes its mirrored projects, threads and requests with it.
const forgetRemoved = (environments: Array<Environment>) => {
  const kept = new Set(environments.map((environment) => environment.id))
  const gone = (value: { environmentId?: string }) =>
    value.environmentId !== undefined && !kept.has(value.environmentId)
  const { threads, projects } = useWorkspace.getState()
  if (!threads.some(gone) && !projects.some(gone)) return
  for (const thread of threads.filter(gone)) {
    if (thread.environmentId) clearPending(thread.environmentId)
  }
  useWorkspace.setState((state) => ({
    threads: state.threads.filter((thread) => !gone(thread)),
    projects: state.projects.filter((project) => !gone(project))
  }))
}

export const watchEnvironments = () => {
  let isLive = true
  ipc
    .environmentsAttach(handleMessage)
    .then((environments) => {
      if (!isLive) return
      useEnvironments.getState().setEnvironments(environments)
      for (const environment of environments) {
        if (isConnected(environment.status)) void sync(environment.id)
      }
    })
    .catch((error: unknown) => console.error('Could not attach to environments', error))
  return () => {
    isLive = false
  }
}

const remoteThreadKey = (threadId: string) => {
  const thread = findThread(threadId)
  return thread?.environmentId ? { environmentId: thread.environmentId, id: remoteIdOf(thread.id) } : null
}

export const remoteSend = async (threadId: string, prompt: Prompt) => {
  const key = remoteThreadKey(threadId)
  if (!key) return false
  const result = await requestEnvironment(key.environmentId, { type: 'desktopSend', threadId: key.id, prompt })
  return result !== null
}

export const remoteStart = async (project: Project, choice: ModelChoice | null, prompt: Prompt) => {
  if (!project.environmentId) return null
  const environmentId = project.environmentId
  const result = await requestEnvironment(environmentId, {
    type: 'desktopStart',
    projectId: remoteIdOf(project.id),
    choice,
    prompt
  })
  if (result?.type !== 'desktopStart') return null
  const threadId = remoteKey(environmentId, result.threadId)
  await fetchThread(threadId)
  return threadId
}

export const remoteStop = (threadId: string) => {
  const key = remoteThreadKey(threadId)
  if (key) void requestEnvironment(key.environmentId, { type: 'interrupt', threadId: key.id })
}

export const remoteAnswerApproval = async (threadId: string, requestId: string, decision: ApprovalDecision) => {
  const key = remoteThreadKey(threadId)
  if (!key) return
  const answer = decision === 'session' ? 'thread' : decision
  await requestEnvironment(key.environmentId, {
    type: 'answerApproval',
    threadId: key.id,
    requestId,
    decision: answer
  })
}

export const remoteAnswerQuestion = async (threadId: string, requestId: string, answers: Array<string> | null) => {
  const key = remoteThreadKey(threadId)
  if (!key) return
  await requestEnvironment(key.environmentId, { type: 'desktopAnswerQuestion', threadId: key.id, requestId, answers })
}

export const remoteSetChoice = async (threadId: string, choice: ModelChoice) => {
  const key = remoteThreadKey(threadId)
  if (!key) return
  await requestEnvironment(key.environmentId, { type: 'desktopSetChoice', threadId: key.id, choice })
}

export const remoteSettle = (threadId: string, settled: boolean) => {
  const key = remoteThreadKey(threadId)
  if (key) void requestEnvironment(key.environmentId, { type: 'settle', threadId: key.id, settled })
}

export const remoteSnooze = (threadId: string, until: number | null) => {
  const key = remoteThreadKey(threadId)
  if (key) void requestEnvironment(key.environmentId, { type: 'snooze', threadId: key.id, until })
}

export const probeEnvironment = async (host: string, code: string): Promise<EnvironmentProbe | string> => {
  try {
    return await ipc.environmentProbe(host, code)
  } catch (error) {
    return errorText(error)
  }
}

export const pairEnvironment = async (probe: EnvironmentProbe): Promise<Environment | string> => {
  try {
    const environment = await ipc.environmentPair(probe)
    const name = environment.name
    toast.success(t`Added ${name}`)
    return environment
  } catch (error) {
    return errorText(error)
  }
}

export const renameEnvironment = async (id: string, name: string) => {
  try {
    await ipc.environmentRename(id, name)
  } catch (error) {
    toast.error(t`Could not rename the environment`, { description: errorText(error) })
  }
}

export const removeEnvironment = async (environment: Environment) => {
  try {
    await ipc.environmentRemove(environment.id)
    const name = environment.name
    toast.success(t`Removed ${name}`, { description: t`Revoke this Mac in its Settings → Devices too.` })
  } catch (error) {
    toast.error(t`Could not remove the environment`, { description: errorText(error) })
  }
}

export const reconnectEnvironment = (id: string) =>
  ipc.environmentReconnect(id).catch((error: unknown) => console.error('Could not reconnect', error))

// A pasted desktop pairing link fills both fields; the host field keeps the whole link so nothing is lost.
export const isPairLink = (text: string) => text.trim().startsWith('moodcode://desktop#')

export const providersOf = (providers: RemoteProviders | undefined) =>
  (providers?.instances ?? [])
    .filter((instance) => instance.enabled)
    .map((instance) => ({
      instance,
      status: providers?.statuses.find((status) => status.id === instance.id) ?? null
    }))
