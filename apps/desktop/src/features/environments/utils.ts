import { t } from '@lingui/core/macro'
import { useEffect } from 'react'
import { toast } from 'sonner'
import type { Command, CommandResult, DesktopPending, Event, FileTransferMode, Outcome } from '@mood-code/protocol'
import { baseName, joinPath } from '@/features/files/paths'
import { fromRawText, toRawText } from '@/features/files/text'
import type { ModelChoice } from '@/features/models/types'
import { hasBothViews } from '@/features/previews/detect'
import { leaveFullPage } from '@/features/shell/utils'
import { useRail } from '@/features/sidebar/store'
import {
  openEnvironmentTerminal,
  remoteTerminalExited,
  remoteTerminalOutput,
  remoteTerminalsConnected,
  remoteTerminalsOffline
} from '@/features/terminal/utils'
import { useApprovals, useQuestions } from '@/features/threads/store'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import { useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Project, Prompt, SubThread, Thread } from '@/features/workspace/types'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type {
  ApprovalDecision,
  DirEntry,
  Environment,
  EnvironmentMessage,
  EnvironmentProbe,
  EnvironmentStatus,
  ExpectedFile,
  FileRead,
  FileWrite,
  MovedPath,
  SshProbe,
  TextFormat
} from '@/lib/ipc'
import {
  isMirrorProject,
  noteMirrorProjects,
  onEnvironmentOffline,
  onShadowHead,
  onShadowItems,
  onShadowPending
} from './compute'
import { HIDDEN_NAMES, NOT_ON_REMOTE, OMITTED_ITEM_ID, STATUS_LABELS } from './constants'
import {
  applyItemChange,
  isRemotePath,
  mergeHead,
  parseRemoteKey,
  parseRemotePath,
  remoteKey,
  remoteRoot,
  toLocalProject,
  toLocalThread
} from './mirror'
import { useEnvironments } from './store'
import type { RemotePath, RemoteProviders } from './types'
import { compareVersions } from './versions'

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

// The other computer updates itself only when this Mac reached it over SSH and it is the older one.
export const canUpdateRemotely = (environment: Environment) =>
  environment.via === 'ssh' &&
  environment.status.state === 'needsUpdate' &&
  compareVersions(environment.status.remoteVersion, environment.status.localVersion) < 0

export const statusDetail = (environment: Environment) => {
  const { status, name } = environment
  switch (status.state) {
    case 'offline':
      return status.error
    case 'needsUpdate': {
      const { remoteVersion, localVersion } = status
      if (compareVersions(remoteVersion, localVersion) > 0) {
        return t`It runs Mood Code ${remoteVersion}, this Mac ${localVersion}. Update Mood Code on this Mac.`
      }
      if (canUpdateRemotely(environment)) return t`It runs Mood Code ${remoteVersion}, this Mac ${localVersion}.`
      return t`It runs Mood Code ${remoteVersion}, this Mac ${localVersion}. Update Mood Code on ${name}.`
    }
    case 'updating': {
      const { remoteVersion } = status
      return t`Mood Code ${remoteVersion} is updating itself there; this Mac reconnects once it restarts.`
    }
    case 'revoked':
      return t`The other computer revoked this Mac in Settings → Devices. Remove it and pair again.`
    case 'connected':
      return status.address
    case 'connecting':
      return null
  }
}

// Shown on things that only work on this Mac for now, such as forks, pins, queue edits, git and search.
export const refuseOnRemote = () => {
  toast.info(translate(NOT_ON_REMOTE))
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

const mirroredProject = (environmentId: string, project: Project) =>
  toLocalProject(environmentId, project, useRail.getState().hiddenRemote[remoteKey(environmentId, project.id)])

// Mirrors of this Mac's projects run its threads' turns over there; they are never listed here as remote projects.
const listedProjects = (environmentId: string, values: Array<unknown>) => {
  const projects = values.map(asProject)
  noteMirrorProjects(environmentId, projects)
  return projects.filter((project) => project.mirror !== true).map((project) => mirroredProject(environmentId, project))
}

const isShadow = (environmentId: string, thread: Thread) => isMirrorProject(environmentId, thread.projectId)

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

// A phone's shells on other machines, under remoteKey(environment, terminal), so its terminal cap counts them.
const relayedOwners = new Map<string, string>()

export const trackRelayedTerminal = (environmentId: string, terminalId: string, deviceId: string) =>
  relayedOwners.set(remoteKey(environmentId, terminalId), deviceId)

export const relayedTerminalCount = (deviceId: string) =>
  [...relayedOwners.values()].filter((owner) => owner === deviceId).length

const forgetRelayed = (environmentId: string) => {
  for (const key of relayedOwners.keys()) {
    if (parseRemoteKey(key)?.environmentId === environmentId) relayedOwners.delete(key)
  }
}

const watchCounts = new Map<string, number>()

export const fetchRemoteThread = async (threadId: string) => {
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
  if (watched) await fetchRemoteThread(threadId)
}

// Kept per thread, so two splits showing one remote thread watch it once and the last to close unwatches it.
export const retainRemoteThread = (threadId: string) => {
  const count = watchCounts.get(threadId) ?? 0
  watchCounts.set(threadId, count + 1)
  const key = parseRemoteKey(threadId)
  if (count === 0 && key && isConnected(environmentById(key.environmentId)?.status)) void watchRemote(threadId)
}

export const releaseRemoteThread = (threadId: string) => {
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
    retainRemoteThread(threadId)
    return () => releaseRemoteThread(threadId)
  }, [threadId, environmentId])
}

const sync = async (environmentId: string) => {
  const result = await requestEnvironment(environmentId, { type: 'desktopSync' })
  if (result?.type !== 'desktopSync') return
  setEnvironmentProjects(environmentId, listedProjects(environmentId, result.projects))
  setEnvironmentThreads(
    environmentId,
    result.threads
      .map(asThread)
      .filter((thread) => !isShadow(environmentId, thread))
      .map((thread) => toLocalThread(environmentId, thread))
  )
  clearPending(environmentId)
  for (const pending of result.pending) setPending(environmentId, pending)
  useEnvironments.getState().setProviders(environmentId, result.providers as RemoteProviders)
  for (const threadId of watchCounts.keys()) {
    if (parseRemoteKey(threadId)?.environmentId === environmentId) void watchRemote(threadId)
  }
  for (const root of folderWatchCounts.keys()) {
    const at = parseRemotePath(root)
    if (at?.environmentId === environmentId) sendFolderWatch(at, 'fileWatch')
  }
}

const applyItems = (environmentId: string, event: Extract<Event, { type: 'desktopItems' }>) => {
  const threadId = remoteKey(environmentId, event.threadId)
  if (event.reset) {
    void fetchRemoteThread(threadId)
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
      const remote = asThread(event.thread)
      if (isShadow(environmentId, remote)) {
        onShadowHead(environmentId, remote)
        return
      }
      const head = toLocalThread(environmentId, remote)
      upsertThread(mergeHead(head, findThread(head.id)))
      return
    }
    case 'desktopThreadRemoved':
      useWorkspace.getState().deleteThread(remoteKey(environmentId, event.threadId))
      return
    case 'desktopItems':
      if (!onShadowItems(environmentId, event)) applyItems(environmentId, event)
      return
    case 'desktopPending':
      if (!onShadowPending(environmentId, event.pending)) setPending(environmentId, event.pending)
      return
    case 'desktopProjects':
      setEnvironmentProjects(environmentId, listedProjects(environmentId, event.projects))
      return
    case 'desktopProviders':
      useEnvironments.getState().setProviders(environmentId, event.providers as RemoteProviders)
      return
    case 'terminalOutput':
      remoteTerminalOutput(environmentId, event.terminalId, event.data)
      return
    case 'terminalExited':
      relayedOwners.delete(remoteKey(environmentId, event.terminalId))
      remoteTerminalExited(environmentId, event.terminalId)
      return
    case 'filesChanged': {
      const root = remoteRoot(environmentId, event.projectId)
      const paths = event.paths.map((path) => (path === '' ? root : `${root}/${path}`))
      for (const listener of fileListeners) listener(paths)
      return
    }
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
      if (message.status.state === 'connected' && !isConnected(before)) {
        void sync(message.id)
        remoteTerminalsConnected(message.id)
      }
      if (message.status.state !== 'connected' && isConnected(before)) {
        onEnvironmentOffline(message.id)
        forgetRelayed(message.id)
        remoteTerminalsOffline(message.id)
      }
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
  await fetchRemoteThread(threadId)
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

export const remoteMarkUnread = (threadId: string, unread: boolean) => {
  const key = remoteThreadKey(threadId)
  if (key) void requestEnvironment(key.environmentId, { type: 'markUnread', threadId: key.id, unread })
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

const added = (environment: Environment) => {
  const name = environment.name
  toast.success(t`Added ${name}`)
  return environment
}

export const pairEnvironment = async (probe: EnvironmentProbe): Promise<Environment | string> => {
  try {
    return added(await ipc.environmentPair(probe))
  } catch (error) {
    return errorText(error)
  }
}

export const probeSshEnvironment = async (host: string, user: string, port: number | null) => {
  try {
    return await ipc.environmentSshProbe(host, user, port)
  } catch (error) {
    return errorText(error)
  }
}

export const pairSshEnvironment = async (probe: SshProbe): Promise<Environment | string> => {
  try {
    return added(await ipc.environmentSshPair(probe))
  } catch (error) {
    return errorText(error)
  }
}

// The other computer may still show Allow; once this is cancelled, allowing there pairs nothing here.
export const cancelEnvironmentPairing = () =>
  ipc.environmentPairCancel().catch((error: unknown) => console.error('Could not cancel pairing', error))

export const loadSshHosts = () =>
  ipc.environmentSshHosts().catch((error: unknown) => {
    console.error('Could not read ~/.ssh/config', error)
    return []
  })

export const relayToEnvironment = async (environmentId: string, command: Command): Promise<Outcome> => {
  try {
    return await ipc.environmentRequest(environmentId, command)
  } catch (error) {
    return { status: 'error', error: { code: 'desktopNotReady', message: errorText(error), retryable: true } }
  }
}

const fileResult = async (environmentId: string, command: Command) => {
  const outcome = await ipc.environmentRequest(environmentId, command)
  if (outcome.status === 'error') throw new Error(outcome.error.message)
  return outcome.result
}

const projectPath = (path: string) => {
  const at = parseRemotePath(path)
  if (!at?.projectId) throw new Error(t`That path is not in a project on the other computer.`)
  return { ...at, projectId: at.projectId }
}

const listRemoteDir = async (path: string): Promise<Array<DirEntry>> => {
  const at = projectPath(path)
  const result = await fileResult(at.environmentId, { type: 'fileList', projectId: at.projectId, path: at.relative })
  if (result.type !== 'fileList') return []
  const folder = path.replace(/\/$/, '')
  return result.entries
    .filter((entry) => !HIDDEN_NAMES.has(entry.name))
    .map((entry) => ({
      name: entry.name,
      path: `${folder}/${entry.name}`,
      isDir: entry.kind === 'directory',
      isIgnored: false
    }))
}

// An older Mood Code there sends no version, so the text itself stands in for one and a save reads it once more.
const RAW_VERSION = 'raw:'

// Only whole text files open: saving a cut-off read would drop the rest of the file over there.
const readRemoteFile = async (path: string): Promise<FileRead> => {
  const at = projectPath(path)
  const outcome = await ipc.environmentRequest(at.environmentId, {
    type: 'fileRead',
    projectId: at.projectId,
    path: at.relative
  })
  if (outcome.status === 'error') {
    if (outcome.error.code === 'notFound') return { type: 'missing' }
    throw new Error(outcome.error.message)
  }
  const { result } = outcome
  if (result.type !== 'fileRead') throw new Error(t`The other computer did not send the file.`)
  if (result.binary || result.text === null) return { type: 'binary' }
  // A file with a rendered view needs its whole text, so it comes in pieces.
  if (result.truncated) return hasBothViews(path) ? ipc.previewText(path) : { type: 'tooLarge', size: result.size }
  const version = result.version ?? RAW_VERSION + result.text
  return { type: 'text', ...fromRawText(result.text, result.version !== undefined), version }
}

const writeRemoteFile = async (
  path: string,
  text: string,
  format: TextFormat,
  expected: ExpectedFile
): Promise<FileWrite> => {
  const at = projectPath(path)
  const isRaw = expected.type === 'version' && expected.version.startsWith(RAW_VERSION)
  if (isRaw || expected.type === 'missing') {
    const read = await readRemoteFile(path)
    const isExpected = isRaw ? read.type === 'text' && read.version === expected.version : read.type === 'missing'
    if (!isExpected) return { type: 'changed' }
  }
  const isMixed = format.lineEnding === 'mixed'
  const raw = isMixed ? text : toRawText(text, format)
  const result = await fileResult(at.environmentId, {
    type: 'fileWrite',
    projectId: at.projectId,
    path: at.relative,
    text: raw,
    ...(!isRaw && expected.type !== 'any' && { expected }),
    ...(isMixed && { keepLineEndings: true })
  })
  if (result.type !== 'fileWrite') throw new Error(t`The other computer did not save the file.`)
  if (result.changed === true) return { type: 'changed' }
  return { type: 'written', version: result.version ?? RAW_VERSION + raw }
}

const inProject = (at: { environmentId: string; projectId: string }, relative: string) => {
  const root = remoteRoot(at.environmentId, at.projectId)
  return relative === '' ? root : `${root}/${relative}`
}

// Copy, move and trash run on one machine at a time, inside one of its projects.
const sameProject = (paths: ReadonlyArray<string>) => {
  const [first, ...rest] = paths.map(projectPath)
  if (!first) throw new Error(t`Nothing to change.`)
  if (rest.some((at) => at.environmentId !== first.environmentId || at.projectId !== first.projectId)) {
    throw new Error(t`Copy and move work within one project on another computer.`)
  }
  return { ...first, relatives: [first, ...rest].map((at) => at.relative) }
}

const isMixed = (paths: ReadonlyArray<string>) => paths.some(isRemotePath) && !paths.every(isRemotePath)

export const createAt = async (path: string, directory: boolean) => {
  if (!isRemotePath(path)) return directory ? ipc.fsCreateDir(path) : ipc.fsCreateFile(path)
  const at = projectPath(path)
  await fileResult(at.environmentId, { type: 'fileCreate', projectId: at.projectId, path: at.relative, directory })
}

export const renameAt = async (path: string, name: string) => {
  if (!isRemotePath(path)) return ipc.fsRename(path, name)
  const at = projectPath(path)
  const result = await fileResult(at.environmentId, {
    type: 'fileRename',
    projectId: at.projectId,
    path: at.relative,
    name
  })
  if (result.type !== 'fileRename') throw new Error(t`The other computer did not rename it.`)
  return inProject(at, result.path)
}

export const trashAt = async (paths: Array<string>) => {
  if (!paths.some(isRemotePath)) return ipc.fsTrash(paths)
  if (isMixed(paths)) throw new Error(t`Copy and move work within one project on another computer.`)
  const at = sameProject(paths)
  await fileResult(at.environmentId, { type: 'fileTrash', projectId: at.projectId, paths: at.relatives })
}

export const targetsAt = async (paths: Array<string>, folder: string): Promise<Array<MovedPath>> =>
  [...paths, folder].some(isRemotePath)
    ? paths.map((from) => ({ from, to: joinPath(folder, baseName(from)) }))
    : ipc.fsMoveTargets(paths, folder)

export const transferAt = async (
  paths: Array<string>,
  folder: string,
  mode: FileTransferMode
): Promise<Array<MovedPath>> => {
  const all = [...paths, folder]
  if (!all.some(isRemotePath)) return mode === 'copy' ? ipc.fsCopy(paths, folder) : ipc.fsMove(paths, folder)
  if (isMixed(all)) throw new Error(t`Copy and move work within one project on another computer.`)
  const at = sameProject(all)
  const result = await fileResult(at.environmentId, {
    type: 'fileTransfer',
    projectId: at.projectId,
    paths: at.relatives.slice(0, -1),
    folder: at.relatives.at(-1) ?? '',
    mode
  })
  if (result.type !== 'fileTransfer') throw new Error(t`The other computer did not copy them.`)
  return result.moves.map((move) => ({ from: inProject(at, move.from), to: inProject(at, move.to) }))
}

const fileListeners = new Set<(paths: Array<string>) => void>()

// Local changes come from the folder watcher, a remote project's from its machine's `filesChanged` events.
export const onFilesChanged = async (handler: (paths: Array<string>) => void) => {
  const stopLocal = await ipc.onFsChanged(handler)
  fileListeners.add(handler)
  return () => {
    stopLocal()
    fileListeners.delete(handler)
  }
}

const folderWatchCounts = new Map<string, number>()

const sendFolderWatch = (at: RemotePath, type: 'fileWatch' | 'fileUnwatch') => {
  if (at.projectId === null || !isConnected(environmentById(at.environmentId)?.status)) return
  ipc
    .environmentRequest(at.environmentId, { type, projectId: at.projectId })
    .then((outcome) => {
      if (outcome.status === 'error') console.error('Could not watch remote files', outcome.error.message)
    })
    .catch((error: unknown) => console.error('Could not watch remote files', error))
}

// Returns the cleanup; a local folder stays watched until another replaces it, as before.
export const watchFolder = (root: string) => {
  const at = parseRemotePath(root)
  if (!at) {
    ipc.watchDir(root).catch((error: unknown) => console.error('Watch failed', error))
    return () => undefined
  }
  const count = folderWatchCounts.get(root) ?? 0
  folderWatchCounts.set(root, count + 1)
  if (count === 0) sendFolderWatch(at, 'fileWatch')
  return () => {
    const left = (folderWatchCounts.get(root) ?? 1) - 1
    if (left > 0) {
      folderWatchCounts.set(root, left)
      return
    }
    folderWatchCounts.delete(root)
    sendFolderWatch(at, 'fileUnwatch')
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
    const isUnpaired = await ipc.environmentRemove(environment.id)
    const name = environment.name
    if (isUnpaired) {
      toast.success(t`Removed ${name}`, { description: t`${name} no longer trusts this computer.` })
    } else {
      toast.warning(t`Removed ${name}, but it still trusts this computer`, {
        description: t`${name} could not be reached. On ${name}, open Settings → Devices and revoke this computer.`,
        duration: Infinity,
        closeButton: true
      })
    }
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

export const listDirAt = (path: string) => (isRemotePath(path) ? listRemoteDir(path) : ipc.listDir(path))

export const readFileAt = (path: string) => (isRemotePath(path) ? readRemoteFile(path) : ipc.readFile(path))

export const writeFileAt = (path: string, text: string, format: TextFormat, expected: ExpectedFile) =>
  isRemotePath(path) ? writeRemoteFile(path, text, format, expected) : ipc.writeFile(path, text, format, expected)

export const updateEnvironment = async (environment: Environment) => {
  const name = environment.name
  try {
    const version = await ipc.environmentUpdate(environment.id)
    if (version === null) toast.info(t`Mood Code on ${name} is already up to date. Update this Mac instead.`)
    else toast.success(t`Updating Mood Code on ${name} to ${version}. It reconnects once it restarts.`)
  } catch (error) {
    toast.error(t`Could not update ${name}`, { description: errorText(error) })
  }
}

export type FolderListing = { home: string; path: string; folders: Array<string> }

export const listRemoteFolders = async (environmentId: string, path: string): Promise<FolderListing | string> => {
  const outcome = await relayToEnvironment(environmentId, { type: 'desktopFolderList', path })
  if (outcome.status === 'error') return outcome.error.message
  if (outcome.result.type !== 'desktopFolderList') return t`The other computer did not list its folders.`
  const { home, folders } = outcome.result
  return { home, path: outcome.result.path, folders }
}

export const addRemoteProject = async (environmentId: string, path: string): Promise<Project | string> => {
  const outcome = await relayToEnvironment(environmentId, { type: 'desktopProjectAdd', path })
  if (outcome.status === 'error') return outcome.error.message
  if (outcome.result.type !== 'desktopProjectAdd') return t`The other computer did not add the project.`
  const project = mirroredProject(environmentId, asProject(outcome.result.project))
  useWorkspace.setState((state) => ({
    projects: [...state.projects.filter((candidate) => candidate.id !== project.id), project]
  }))
  return project
}

export const openTerminalOn = (environment: Environment) => {
  leaveFullPage()
  openEnvironmentTerminal(environment.id, environment.name)
}

export const viaLabel = (environment: Environment) => {
  if (environment.via === 'link' || !environment.ssh) return t`remote link`
  const { host, user } = environment.ssh
  const target = user ? `${user}@${host}` : host
  return t`SSH ${target}`
}
