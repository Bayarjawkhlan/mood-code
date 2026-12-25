import { plural, t } from '@lingui/core/macro'
import type { Command, CommandResult, DesktopPending, Event } from '@mood-code/protocol'
import type { ModelChoice } from '@/features/models/types'
import { useApprovals, useQuestions } from '@/features/threads/store'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { ChatItem, NoticeAction, Project, Prompt, SubThread, Thread, TurnStatus } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { ApprovalDecision, SyncBackReport, SyncOutReport, SyncRequest } from '@/lib/ipc'
import {
  applyItemChange,
  folderMirrorKey,
  isShadowTurnOver,
  remoteKey,
  scratchMirrorKey,
  shadowItems,
  shadowSubThreads
} from './mirror'
import { useEnvironments } from './store'

export type ComputeHandlers = {
  // `quiet`: the remote already wrote the turn's "Worked …" notice into the transcript.
  onEnd: (status: TurnStatus, quiet: boolean) => void
  onFail: (message: string, action?: NoticeAction) => void
}

type Phase = 'syncing' | 'running' | 'returning'

type ComputeRun = {
  threadId: string
  environmentId: string
  request: SyncRequest | null
  shadowId: string | null
  endedBefore: number | null
  baseline: Set<string>
  phase: Phase
  isStopRequested: boolean
  handlers: ComputeHandlers
}

const runs = new Map<string, ComputeRun>()
const shadowOwners = new Map<string, string>()
const mirrorProjects = new Set<string>()

class ComputeError extends Error {}

const environmentById = (id: string) =>
  useEnvironments.getState().environments.find((environment) => environment.id === id) ?? null

const environmentName = (id: string) => environmentById(id)?.name ?? t`the other computer`

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

const change = (threadId: string, update: (thread: Thread) => Thread) =>
  useWorkspace.getState().changeThread(threadId, update)

const appendItems = (threadId: string, items: Array<ChatItem>) =>
  change(threadId, (thread) => ({ ...thread, items: [...thread.items, ...items] }))

const request = async (environmentId: string, command: Command): Promise<CommandResult> => {
  const outcome = await ipc.environmentRequest(environmentId, command)
  if (outcome.status === 'error') throw new ComputeError(outcome.error.message)
  return outcome.result
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const noteMirrorProjects = (environmentId: string, projects: ReadonlyArray<Project>) => {
  for (const project of projects) {
    if (project.mirror === true) mirrorProjects.add(remoteKey(environmentId, project.id))
  }
}

export const isMirrorProject = (environmentId: string, remoteProjectId: string | null) =>
  remoteProjectId !== null && mirrorProjects.has(remoteKey(environmentId, remoteProjectId))

export const isComputeRunning = (threadId: string) => runs.has(threadId)

const shadowOwner = (environmentId: string, remoteThreadId: string) =>
  shadowOwners.get(remoteKey(environmentId, remoteThreadId)) ?? null

const projectOf = (thread: Thread) =>
  useWorkspace.getState().projects.find((project) => project.id === thread.projectId) ?? null

const isScheduleRun = (thread: Thread) => thread.schedule?.role === 'run' && thread.projectId === null

// `root` null is a scratch folder made fresh over there: nothing goes out and nothing comes back.
type MirrorTarget = { key: string; name: string; root: string | null; envFiles: boolean }

const baseName = (path: string) => path.split('/').filter(Boolean).pop() ?? path

const mirrorTargetOf = async (thread: Thread): Promise<MirrorTarget | null> => {
  if (isScheduleRun(thread)) {
    if (!thread.cwd) return { key: scratchMirrorKey(thread.id), name: thread.title, root: null, envFiles: false }
    const { cwd } = thread
    const project = useWorkspace
      .getState()
      .projects.find((candidate) => candidate.environmentId === undefined && candidate.path === cwd)
    return { key: await folderMirrorKey(cwd), name: baseName(cwd), root: cwd, envFiles: project?.syncEnvFiles === true }
  }
  const project = projectOf(thread)
  if (!project) return null
  return { key: project.id, name: project.name, root: project.path, envFiles: project.syncEnvFiles === true }
}

// Why this thread cannot run on that environment now, or null when it can.
export const computeBlocker = (thread: Thread, environmentId: string): string | null => {
  const environment = environmentById(environmentId)
  if (!environment) return t`That environment was removed.`
  const name = environment.name
  if (environment.via !== 'ssh') return t`${name} is connected by a pairing link. Running here needs SSH for now.`
  if (environment.status.state !== 'connected') return t`${name} is offline.`
  if (isScheduleRun(thread)) return null
  const project = projectOf(thread)
  if (!project || project.environmentId !== undefined) return t`Only a project on this Mac can run on ${name}.`
  if (thread.worktree || thread.removedWorktree) return t`A thread in a worktree runs on this Mac only.`
  return null
}

const setPending = (threadId: string, approvals: Array<PendingApproval>, questions: Array<PendingQuestion>) => {
  useApprovals.setState((state) => ({ byThread: { ...state.byThread, [threadId]: approvals } }))
  useQuestions.setState((state) => ({ byThread: { ...state.byThread, [threadId]: questions } }))
}

const mergeShadowItems = (run: ComputeRun, items: Array<ChatItem>, removed: ReadonlyArray<string>) => {
  const mapped = shadowItems(run.environmentId, items, run.baseline)
  const gone = removed.map((id) => remoteKey(run.environmentId, id))
  if (mapped.length === 0 && gone.length === 0) return
  change(run.threadId, (thread) => ({ ...thread, items: applyItemChange(thread.items, mapped, gone) }))
}

const fetchShadow = async (environmentId: string, shadowId: string) => {
  const result = await request(environmentId, { type: 'desktopThread', threadId: shadowId })
  if (result.type !== 'desktopThread') throw new ComputeError(t`The other computer did not send the thread.`)
  return result.thread as Thread
}

const conflictText = (count: number, name: string) =>
  plural(count, {
    one: `# file changed here and on ${name} during this turn. Yours is kept; compare it with the agent's version.`,
    other: `# files changed here and on ${name} during this turn. Yours are kept; compare them with the agent's versions.`
  })

const reportItems = (report: SyncBackReport, run: ComputeRun): Array<ChatItem> => {
  const name = environmentName(run.environmentId)
  const items: Array<ChatItem> = []
  const changed = report.written.length + report.deleted.length
  if (changed > 0) {
    const text = plural(changed, {
      one: `Brought back # changed file from ${name}`,
      other: `Brought back # changed files from ${name}`
    })
    items.push({ id: newId(), kind: 'notice', tone: 'info', text })
  }
  if (report.conflicts.length > 0) {
    items.push({
      id: newId(),
      kind: 'notice',
      tone: 'error',
      text: conflictText(report.conflicts.length, name),
      conflicts: report.conflicts,
      root: run.request?.root
    })
  }
  return items
}

const keptItem = (kept: SyncOutReport['kept'], run: ComputeRun): ChatItem => {
  const name = environmentName(run.environmentId)
  const text = plural(kept.length, {
    one: `# file on ${name} was changed by a turn that was cut off. It is not in your project; compare it with yours.`,
    other: `# files on ${name} were changed by a turn that was cut off. They are not in your project; compare them with yours.`
  })
  return { id: newId(), kind: 'notice', tone: 'info', text, conflicts: kept, root: run.request?.root }
}

const missedItem = (run: ComputeRun): ChatItem => {
  const name = environmentName(run.environmentId)
  const text = t`Some files a cut-off turn left on ${name} could not be read, so they were not copied here.`
  return { id: newId(), kind: 'notice', tone: 'error', text }
}

const finish = (run: ComputeRun) => {
  runs.delete(run.threadId)
  if (run.shadowId) {
    shadowOwners.delete(remoteKey(run.environmentId, run.shadowId))
    void ipc
      .environmentRequest(run.environmentId, { type: 'unwatchThread', threadId: run.shadowId })
      .catch(() => undefined)
  }
  setPending(run.threadId, [], [])
}

const bringBack = async (run: ComputeRun, status: TurnStatus, quiet: boolean) => {
  if (run.phase === 'returning') return
  run.phase = 'returning'
  const syncRequest = run.request
  finish(run)
  if (!syncRequest) {
    run.handlers.onEnd(status, quiet)
    return
  }
  try {
    const report = await ipc.environmentSyncBack(syncRequest)
    appendItems(run.threadId, reportItems(report, run))
    run.handlers.onEnd(status, quiet)
  } catch (error) {
    void ipc.environmentSyncAbandon(syncRequest.id, syncRequest.projectId, syncRequest.turnId).catch(() => undefined)
    const name = environmentName(run.environmentId)
    const reason = errorText(error)
    run.handlers.onFail(t`Could not bring the changes back from ${name}; nothing was applied. ${reason}`)
  }
}

const abandon = (run: ComputeRun, message: string, action?: NoticeAction) => {
  finish(run)
  run.phase = 'returning'
  const syncRequest = run.request
  if (syncRequest) {
    void ipc.environmentSyncAbandon(syncRequest.id, syncRequest.projectId, syncRequest.turnId).catch(() => undefined)
  }
  run.handlers.onFail(message, action)
}

const startOrSend = async (run: ComputeRun, remoteProjectId: string, choice: ModelChoice | null, prompt: Prompt) => {
  const thread = findThread(run.threadId)
  const known = thread?.computeThreads?.[run.environmentId] ?? null
  if (known) {
    try {
      const shadow = await fetchShadow(run.environmentId, known)
      run.shadowId = known
      run.baseline = new Set(shadow.items.map((item) => item.id))
      run.endedBefore = shadow.lastTurnEndedAt
      shadowOwners.set(remoteKey(run.environmentId, known), run.threadId)
      await request(run.environmentId, { type: 'watchThread', threadId: known })
      if (choice) await request(run.environmentId, { type: 'desktopSetChoice', threadId: known, choice })
      await request(run.environmentId, { type: 'desktopSend', threadId: known, prompt })
      return
    } catch (error) {
      shadowOwners.delete(remoteKey(run.environmentId, known))
      // A shadow thread removed over there starts again; anything else is a real failure.
      if (!(error instanceof ComputeError) || run.shadowId === known) throw error
    }
  }
  const started = await request(run.environmentId, {
    type: 'desktopStart',
    projectId: remoteProjectId,
    choice,
    prompt
  })
  if (started.type !== 'desktopStart') throw new ComputeError(t`The other computer did not start the thread.`)
  run.shadowId = started.threadId
  run.baseline = new Set()
  run.endedBefore = null
  shadowOwners.set(remoteKey(run.environmentId, started.threadId), run.threadId)
  useWorkspace.getState().updateThread(run.threadId, {
    computeThreads: { ...findThread(run.threadId)?.computeThreads, [run.environmentId]: started.threadId }
  })
  await request(run.environmentId, { type: 'watchThread', threadId: started.threadId })
  const shadow = await fetchShadow(run.environmentId, started.threadId)
  applyShadowHead(run, shadow)
}

export const runOnEnvironment = async (threadId: string, prompt: Prompt, handlers: ComputeHandlers) => {
  const thread = findThread(threadId)
  const environmentId = thread?.runsOn
  if (!thread || environmentId === undefined) return
  const blocker = computeBlocker(thread, environmentId)
  if (blocker) {
    handlers.onFail(blocker, { kind: 'runHere' })
    return
  }
  const run: ComputeRun = {
    threadId,
    environmentId,
    request: null,
    shadowId: null,
    endedBefore: null,
    baseline: new Set(),
    phase: 'syncing',
    isStopRequested: false,
    handlers
  }
  runs.set(threadId, run)
  try {
    const target = await mirrorTargetOf(thread)
    if (!target) throw new ComputeError(t`This thread’s project was removed.`)
    const mirror = await request(environmentId, { type: 'desktopMirror', projectId: target.key, name: target.name })
    if (mirror.type !== 'desktopMirror') throw new ComputeError(t`The other computer did not make the mirror folder.`)
    mirrorProjects.add(remoteKey(environmentId, mirror.projectId))
    if (target.root !== null) {
      run.request = {
        id: environmentId,
        projectId: target.key,
        root: target.root,
        remoteDir: mirror.path,
        envFiles: target.envFiles,
        turnId: newId()
      }
      const { kept, missed } = await ipc.environmentSyncOut(run.request)
      if (kept.length > 0) appendItems(threadId, [keptItem(kept, run)])
      if (missed) appendItems(threadId, [missedItem(run)])
    }
    if (runs.get(threadId) !== run) return
    if (run.isStopRequested) {
      await bringBack(run, 'stopped', false)
      return
    }
    run.phase = 'running'
    await startOrSend(run, mirror.projectId, thread.choice, prompt)
  } catch (error) {
    if (runs.get(threadId) !== run) return
    const name = environmentName(environmentId)
    const reason = errorText(error)
    abandon(run, t`Could not run this turn on ${name}: ${reason}`, { kind: 'runHere' })
  }
}

export const stopOnEnvironment = (threadId: string) => {
  const run = runs.get(threadId)
  if (!run) return false
  run.isStopRequested = true
  if (run.phase === 'running' && run.shadowId) {
    void ipc.environmentRequest(run.environmentId, { type: 'interrupt', threadId: run.shadowId }).catch(() => undefined)
  }
  return true
}

export const answerApprovalOnEnvironment = async (threadId: string, requestId: string, decision: ApprovalDecision) => {
  const run = runs.get(threadId)
  if (!run?.shadowId) return false
  useApprovals.getState().remove(threadId, requestId)
  await ipc.environmentRequest(run.environmentId, {
    type: 'answerApproval',
    threadId: run.shadowId,
    requestId,
    decision: decision === 'session' ? 'thread' : decision
  })
  return true
}

export const answerQuestionOnEnvironment = async (
  threadId: string,
  requestId: string,
  answers: Array<string> | null
) => {
  const run = runs.get(threadId)
  if (!run?.shadowId) return false
  await ipc.environmentRequest(run.environmentId, {
    type: 'desktopAnswerQuestion',
    threadId: run.shadowId,
    requestId,
    answers
  })
  return true
}

const applyShadowHead = (run: ComputeRun, head: Thread) => {
  if (head.items.length > 0) mergeShadowItems(run, head.items, [])
  change(run.threadId, (thread) => ({
    ...thread,
    subThreads: shadowSubThreads(run.environmentId, head.subThreads, thread.subThreads)
  }))
  if (run.phase === 'running' && isShadowTurnOver(head, run.endedBefore)) {
    void bringBack(run, head.lastTurnStatus ?? 'done', true)
  }
}

const runOfShadow = (environmentId: string, remoteThreadId: string) => {
  const threadId = shadowOwner(environmentId, remoteThreadId)
  return threadId === null ? null : (runs.get(threadId) ?? null)
}

export const onShadowHead = (environmentId: string, head: Thread) => {
  const run = runOfShadow(environmentId, head.id)
  if (run) applyShadowHead(run, head)
}

export const onShadowItems = (environmentId: string, event: Extract<Event, { type: 'desktopItems' }>) => {
  const run = runOfShadow(environmentId, event.threadId)
  if (!run) return shadowOwner(environmentId, event.threadId) !== null
  if (event.reset) {
    fetchShadow(environmentId, event.threadId)
      .then((shadow) => mergeShadowItems(run, shadow.items, []))
      .catch(() => undefined)
    return true
  }
  const items = event.items as Array<ChatItem>
  if (event.subThreadId == null) {
    mergeShadowItems(run, items, event.removed)
    return true
  }
  const subId = remoteKey(environmentId, event.subThreadId)
  const mapped = shadowItems(environmentId, items, new Set())
  const gone = event.removed.map((id) => remoteKey(environmentId, id))
  change(run.threadId, (thread) => ({
    ...thread,
    subThreads: thread.subThreads.map((sub): SubThread =>
      sub.id === subId ? { ...sub, items: applyItemChange(sub.items, mapped, gone) } : sub
    )
  }))
  return true
}

export const onShadowPending = (environmentId: string, pending: DesktopPending) => {
  const run = runOfShadow(environmentId, pending.threadId)
  if (!run) return shadowOwner(environmentId, pending.threadId) !== null
  setPending(run.threadId, pending.approvals as Array<PendingApproval>, pending.questions as Array<PendingQuestion>)
  return true
}

export const onEnvironmentOffline = (environmentId: string) => {
  const name = environmentName(environmentId)
  for (const run of [...runs.values()]) {
    if (run.environmentId !== environmentId) continue
    abandon(run, t`${name} went offline during this turn. Nothing from it was applied here.`, { kind: 'runHere' })
  }
}

export type EnvironmentLoad = Extract<CommandResult, { type: 'desktopLoad' }>

export const fetchLoad = async (environmentId: string): Promise<EnvironmentLoad | null> => {
  try {
    const result = await request(environmentId, { type: 'desktopLoad' })
    return result.type === 'desktopLoad' ? result : null
  } catch {
    return null
  }
}

const GIGABYTE = 1_000_000_000

export const loadLabel = (load: EnvironmentLoad) => {
  const cpus = load.cpus
  const cores = plural(cpus, { one: '# CPU', other: '# CPUs' })
  if (load.freeMemory == null) return cores
  const free = (load.freeMemory / GIGABYTE).toFixed(load.freeMemory < 10 * GIGABYTE ? 1 : 0)
  return t`${free} GB free · ${cores}`
}
