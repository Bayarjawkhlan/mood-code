import { plural, t } from '@lingui/core/macro'
import { open } from '@tauri-apps/plugin-dialog'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { useSettings } from '@/features/settings/store'
import { useSplits } from '@/features/splits/store'
import { questionsSummary } from '@/features/threads/questions'
import { useApprovals, useQuestions } from '@/features/threads/store'
import {
  answerApproval,
  answerQuestion,
  choiceProvider,
  deleteThread,
  newThreadChoice,
  stopTurn,
  submitPrompt
} from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { ChatItem, ProjectId, ScheduleLink, Thread } from '@/features/workspace/types'
import { newProjectColor } from '@/features/workspace/utils'
import { WEEKDAY_DAY, formatClock, formatDate } from '@/lib/dates'
import { ipc } from '@/lib/ipc'
import type { ImportableTask, Repeat, ScheduleEntry, ScheduleFiles, ScheduleFire } from '@/lib/ipc'
import {
  APPROVAL_TIMEOUT_MS,
  DEFAULT_CRON,
  DEFAULT_TIME,
  IMPROVE_PROMPT,
  PREVIEW_COUNT,
  PREVIEW_REFRESH_MS,
  PROPOSAL_RULE,
  SYNC_DELAY_MS,
  TRANSCRIPT_LIMIT
} from './constants'
import { useSchedules } from './store'
import type { DiffLine, RepeatKind, Schedule, ScheduleDraft, ScheduleRun } from './types'

const findSchedule = (id: string) => useSchedules.getState().schedules.find((schedule) => schedule.id === id)

const findThread = (id: string | null) =>
  id === null ? undefined : useWorkspace.getState().threads.find((thread) => thread.id === id)

// Labels

const clockLabel = (hour: number, minute: number) => formatClock(new Date(2000, 0, 1, hour, minute))

// 2023-01-01 was a Sunday, so cron day N of that week is 2023-01-(1 + N).
export const weekdayName = (day: number) => formatDate(new Date(2023, 0, 1 + day), { weekday: 'long' })

export const repeatLabel = (repeat: Repeat) => {
  switch (repeat.type) {
    case 'manual':
      return t`Manual`
    case 'hourly': {
      const minute = String(repeat.minute).padStart(2, '0')
      return t`Hourly at :${minute}`
    }
    case 'daily': {
      const time = clockLabel(repeat.hour, repeat.minute)
      return t`Daily at ${time}`
    }
    case 'weekdays': {
      const time = clockLabel(repeat.hour, repeat.minute)
      return t`Weekdays at ${time}`
    }
    case 'weekly': {
      const time = clockLabel(repeat.hour, repeat.minute)
      if (repeat.weekday < 0 || repeat.weekday > 6) return t`Weekly at ${time}`
      const weekday = weekdayName(repeat.weekday)
      return t`${weekday}s at ${time}`
    }
    case 'custom': {
      const cron = repeat.cron
      return t`Custom (${cron})`
    }
  }
}

export const scheduleStatusLabel = (schedule: Schedule) => {
  if (!schedule.enabled) return t`Paused`
  const repeat = repeatLabel(schedule.repeat)
  return t`Active · ${repeat}`
}

const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0)

export const formatWhen = (time: number, now: number) => {
  const clock = formatClock(time)
  const days = Math.round((startOfDay(time) - startOfDay(now)) / 86_400_000)
  if (days === 0) return t`today at ${clock}`
  if (days === 1) return t`tomorrow at ${clock}`
  if (days === -1) return t`yesterday at ${clock}`
  const date = formatDate(time, WEEKDAY_DAY)
  return t`${date} at ${clock}`
}

export const timeZoneName = () => Intl.DateTimeFormat().resolvedOptions().timeZone

export const runStatusLabel = (run: ScheduleRun, needsApproval: boolean) => {
  if (run.status === 'running' && needsApproval) return t`Needs approval`
  switch (run.status) {
    case 'running':
      return t`Running`
    case 'done':
      return t`Done`
    case 'failed':
      return t`Failed`
    case 'stopped':
      return t`Stopped`
    case 'skipped': {
      const reason = run.reason ?? t`still running`
      return t`Skipped (${reason})`
    }
  }
}

export const folderLabel = (folder: string | null) => folder ?? t`None (a new scratch folder each run)`

export const pickFolder = async () => {
  const selected = await open({
    directory: true,
    multiple: false,
    title: t`Folder the schedule runs in`
  })
  return typeof selected === 'string' ? selected : null
}

// Repeat editing

const repeatTime = (repeat: Repeat) => {
  switch (repeat.type) {
    case 'daily':
    case 'weekdays':
    case 'weekly':
      return { hour: repeat.hour, minute: repeat.minute }
    case 'hourly':
      return { ...DEFAULT_TIME, minute: repeat.minute }
    case 'manual':
    case 'custom':
      return DEFAULT_TIME
  }
}

export const repeatOfKind = (kind: RepeatKind, previous: Repeat): Repeat => {
  const { hour, minute } = repeatTime(previous)
  switch (kind) {
    case 'manual':
      return { type: 'manual' }
    case 'hourly':
      return { type: 'hourly', minute }
    case 'daily':
    case 'weekdays':
      return { type: kind, hour, minute }
    case 'weekly':
      return {
        type: 'weekly',
        weekday: previous.type === 'weekly' ? previous.weekday : 1,
        hour,
        minute
      }
    case 'custom':
      return {
        type: 'custom',
        cron: previous.type === 'custom' ? previous.cron : DEFAULT_CRON
      }
  }
}

export const withTime = (repeat: Repeat, value: string): Repeat => {
  const [hour, minute] = value.split(':').map(Number)
  if (hour === undefined || minute === undefined || Number.isNaN(hour) || Number.isNaN(minute)) return repeat
  switch (repeat.type) {
    case 'daily':
    case 'weekdays':
    case 'weekly':
      return { ...repeat, hour, minute }
    default:
      return repeat
  }
}

export const timeValue = (hour: number, minute: number) =>
  `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`

export const defaultScheduleChoice = (): ModelChoice => ({
  ...newThreadChoice(),
  access: 'auto'
})

// The engine: Rust decides when a schedule is due, this side starts the run as a normal thread.

const scheduleEntries = (): Array<ScheduleEntry> =>
  useSchedules.getState().schedules.map((schedule) => ({
    id: schedule.id,
    repeat: schedule.repeat,
    enabled: schedule.enabled,
    after: schedule.anchorAt,
    running: schedule.history.some((run) => run.status === 'running')
  }))

let syncTimer: ReturnType<typeof setTimeout> | undefined
// Rust may fire runs missed while the app was closed as soon as it has the list, so it waits for the listener.
let listening = false

const syncSoon = () => {
  if (!listening) return
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    ipc.schedulerSync(scheduleEntries()).catch((error: unknown) => console.error('Could not sync schedules', error))
  }, SYNC_DELAY_MS)
}

const newThreadRecord = (
  choice: ModelChoice,
  projectId: ProjectId | null,
  title: string,
  schedule: ScheduleLink,
  cwd?: string
): Thread => {
  const now = Date.now()
  return {
    id: newId(),
    projectId,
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
    ...(cwd ? { cwd } : {})
  }
}

// The agent reads this, so it stays English in the system locale whatever language the app shows.
const runPrompt = (schedule: Schedule, dueAt: number, late: boolean, instructions: string) => {
  const due = new Date(dueAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  return `${schedule.name} · scheduled run for ${due}${late ? ' (ran late)' : ''}\n\n${instructions}`
}

type RunRequest = { dueAt: number; late: boolean }

export const instructionsError = (error: unknown) => {
  const detail = String(error)
  return t`Could not read the instructions: ${detail}`
}

const failRun = (schedule: Schedule, request: RunRequest, reason: string) => {
  const now = Date.now()
  useSchedules.getState().addRun(schedule.id, {
    id: newId(),
    threadId: null,
    dueAt: request.dueAt,
    startedAt: now,
    endedAt: now,
    status: 'failed',
    late: request.late,
    reason
  })
  const { name } = schedule
  toast.error(t`${name}: ${reason}`)
}

const startRun = async (scheduleId: string, request: RunRequest) => {
  const schedule = findSchedule(scheduleId)
  if (!schedule) return null
  let instructions: string
  try {
    instructions = (await ipc.scheduleFiles(scheduleId)).instructions.trim()
  } catch (error) {
    failRun(schedule, request, instructionsError(error))
    return null
  }
  if (!instructions) {
    failRun(schedule, request, t`The instructions are empty`)
    return null
  }
  const { instances } = useProviders.getState()
  const instance = instances.find((entry) => entry.id === schedule.choice.instanceId)
  if (!instance && instances.length > 0) {
    failRun(schedule, request, t`Its provider instance was deleted; edit the schedule to pick another`)
    return null
  }
  if (instance?.enabled === false) {
    const { displayName } = instance
    failRun(schedule, request, t`${displayName} is turned off in Settings → Providers`)
    return null
  }
  const workspace = useWorkspace.getState()
  const projectId =
    schedule.folder === null ? null : workspace.addProject(schedule.folder, newProjectColor()).project.id
  const thread = newThreadRecord(schedule.choice, projectId, schedule.name, {
    scheduleId,
    role: 'run'
  })
  workspace.addThread(thread)
  useSchedules.getState().addRun(scheduleId, {
    id: newId(),
    threadId: thread.id,
    dueAt: request.dueAt,
    startedAt: Date.now(),
    endedAt: null,
    status: 'running',
    late: request.late,
    reason: null
  })
  submitPrompt(thread.id, {
    text: runPrompt(schedule, request.dueAt, request.late, instructions),
    images: [],
    attachments: []
  })
  return thread.id
}

export const runNow = async (scheduleId: string) => {
  const schedule = findSchedule(scheduleId)
  if (!schedule) return null
  if (schedule.history.some((run) => run.status === 'running')) {
    toast.error(t`The previous run is still going`)
    return null
  }
  return startRun(scheduleId, { dueAt: Date.now(), late: false })
}

const handleFire = (fire: ScheduleFire) => {
  const schedule = findSchedule(fire.scheduleId)
  if (!schedule) return
  useSchedules.getState().update(schedule.id, {
    anchorAt: Math.max(schedule.anchorAt, fire.firedAt)
  })
  if (fire.kind === 'skippedRunning') {
    useSchedules.getState().addRun(schedule.id, {
      id: newId(),
      threadId: null,
      dueAt: fire.dueAt,
      startedAt: fire.firedAt,
      endedAt: fire.firedAt,
      status: 'skipped',
      late: false,
      reason: t`still running`
    })
    return
  }
  void startRun(schedule.id, {
    dueAt: fire.dueAt,
    late: fire.kind === 'runLate'
  })
}

const isScheduleShown = (scheduleId: string) =>
  useSplits.getState().splits.some((split) => split.page?.kind === 'schedule' && split.page.scheduleId === scheduleId)

// `failure` ends a run that is still going; the turn is being stopped, so its own end is not waited for.
const finishRun = (scheduleId: string, run: ScheduleRun, thread: Thread, failure: string | null = null) => {
  const status = failure ? 'failed' : (thread.lastTurnStatus ?? 'failed')
  const schedules = useSchedules.getState()
  schedules.updateRun(scheduleId, run.id, {
    status,
    endedAt: failure ? Date.now() : (thread.lastTurnEndedAt ?? Date.now()),
    ...(failure ? { reason: failure } : {})
  })
  if (!isScheduleShown(scheduleId)) schedules.update(scheduleId, { unread: true })
  if (useSettings.getState().settleScheduleRuns) {
    useWorkspace.getState().updateThread(thread.id, { settledAt: Date.now(), pinnedAt: null })
  }
  if (status === 'done' && findSchedule(scheduleId)?.suggestImprovements) void improveFromRun(scheduleId, run.id)
}

type RunningRun = { scheduleId: string; run: ScheduleRun }

const runningRuns = () =>
  useSchedules
    .getState()
    .schedules.flatMap((schedule) =>
      schedule.history.flatMap((run): Array<RunningRun> =>
        run.status === 'running' && run.threadId ? [{ scheduleId: schedule.id, run }] : []
      )
    )

let running: Array<RunningRun> = []

const checkRuns = (threads: Array<Thread>) => {
  for (const { scheduleId, run } of running) {
    const thread = threads.find((candidate) => candidate.id === run.threadId)
    if (!thread) {
      useSchedules.getState().updateRun(scheduleId, run.id, {
        status: 'failed',
        endedAt: Date.now(),
        reason: t`its thread was deleted`
      })
      continue
    }
    if (thread.turnStartedAt === null && thread.lastTurnStatus !== null) finishRun(scheduleId, run, thread)
  }
}

const approvalTimers = new Map<string, ReturnType<typeof setTimeout>>()

const timeOutApproval = (threadId: string) => {
  approvalTimers.delete(threadId)
  const entry = running.find(({ run }) => run.threadId === threadId)
  const thread = useWorkspace.getState().threads.find((candidate) => candidate.id === threadId)
  if (!entry || !thread) return
  for (const approval of useApprovals.getState().byThread[threadId] ?? []) {
    void answerApproval(threadId, approval.requestId, 'deny')
  }
  for (const question of useQuestions.getState().byThread[threadId] ?? []) {
    void answerQuestion(threadId, question.requestId, null)
  }
  stopTurn(threadId)
  const minutes = APPROVAL_TIMEOUT_MS / 60_000
  const reason = plural(minutes, {
    one: 'no one answered an approval within # minute',
    other: 'no one answered an approval within # minutes'
  })
  finishRun(entry.scheduleId, entry.run, thread, reason)
}

const isWaiting = (threadId: string) =>
  (useApprovals.getState().byThread[threadId]?.length ?? 0) > 0 ||
  (useQuestions.getState().byThread[threadId]?.length ?? 0) > 0

// No one may be at the computer during a run, so a wait for approval or an answer has a deadline.
const watchApprovals = () => {
  const waiting = new Set(running.flatMap(({ run }) => (run.threadId && isWaiting(run.threadId) ? [run.threadId] : [])))
  for (const [threadId, timer] of approvalTimers) {
    if (waiting.has(threadId)) continue
    clearTimeout(timer)
    approvalTimers.delete(threadId)
  }
  for (const threadId of waiting) {
    if (!approvalTimers.has(threadId)) {
      approvalTimers.set(
        threadId,
        setTimeout(() => timeOutApproval(threadId), APPROVAL_TIMEOUT_MS)
      )
    }
  }
}

export const startScheduler = () => {
  let cancelled = false
  const stops: Array<() => void> = []
  running = runningRuns()
  stops.push(
    useApprovals.subscribe((state, previous) => {
      if (state.byThread !== previous.byThread) watchApprovals()
    }),
    useQuestions.subscribe((state, previous) => {
      if (state.byThread !== previous.byThread) watchApprovals()
    }),
    useSchedules.subscribe((state, previous) => {
      if (state.schedules === previous.schedules) return
      running = runningRuns()
      syncSoon()
    }),
    useWorkspace.subscribe((state, previous) => {
      // Finishing a run changes the workspace again, so the check runs outside this notification.
      if (state.threads !== previous.threads && running.length > 0) queueMicrotask(() => checkRuns(state.threads))
    })
  )
  void Promise.all([ipc.onScheduleFired(handleFire), ipc.onScheduleFilesChanged(useSchedules.getState().bumpFiles)])
    .then((unlisteners) => {
      if (cancelled) {
        for (const unlisten of unlisteners) unlisten()
        return
      }
      stops.push(...unlisteners)
      listening = true
      syncSoon()
    })
    .catch((error: unknown) => console.error('Could not listen for schedule runs', error))
  return () => {
    cancelled = true
    listening = false
    for (const stop of stops) stop()
    for (const timer of approvalTimers.values()) clearTimeout(timer)
    approvalTimers.clear()
  }
}

// Schedule CRUD

export const createSchedule = async (draft: ScheduleDraft, enabled = true) => {
  const now = Date.now()
  const schedule: Schedule = {
    id: newId(),
    name: draft.name,
    description: draft.description,
    folder: draft.folder,
    choice: draft.choice,
    repeat: draft.repeat,
    enabled,
    suggestImprovements: false,
    anchorAt: now,
    chatThreadId: null,
    unread: false,
    createdAt: now,
    history: []
  }
  await ipc.scheduleDir(schedule.id)
  await ipc.scheduleWriteInstructions(schedule.id, draft.instructions)
  useSchedules.getState().add(schedule)
  return schedule
}

export const saveSchedule = async (id: string, draft: ScheduleDraft) => {
  const schedule = findSchedule(id)
  if (!schedule) return
  await ipc.scheduleWriteInstructions(id, draft.instructions)
  const repeatChanged = JSON.stringify(schedule.repeat) !== JSON.stringify(draft.repeat)
  useSchedules.getState().update(id, {
    name: draft.name,
    description: draft.description,
    folder: draft.folder,
    choice: draft.choice,
    repeat: draft.repeat,
    ...(repeatChanged ? { anchorAt: Date.now() } : {})
  })
}

export const setScheduleEnabled = (id: string, enabled: boolean) =>
  useSchedules.getState().update(id, enabled ? { enabled, anchorAt: Date.now() } : { enabled })

export const deleteSchedule = async (id: string) => {
  const schedule = findSchedule(id)
  if (!schedule) return
  if (schedule.chatThreadId) deleteThread(schedule.chatThreadId)
  const splits = useSplits.getState()
  for (let index = splits.splits.length - 1; index >= 0; index--) {
    const page = splits.splits[index]?.page
    if (page?.kind === 'schedule' && page.scheduleId === id) useSplits.getState().close(index)
  }
  useSchedules.getState().remove(id)
  try {
    await ipc.scheduleRemove(id)
  } catch (error) {
    const detail = String(error)
    toast.error(t`Could not remove the schedule folder: ${detail}`)
  }
}

export const importTasks = async (tasks: Array<ImportableTask>) => {
  const choice = defaultScheduleChoice()
  let imported = 0
  for (const task of tasks) {
    try {
      await createSchedule(
        {
          name: task.name,
          description: task.description,
          folder: null,
          choice,
          repeat: { type: 'manual' },
          instructions: task.instructions
        },
        false
      )
      imported++
    } catch (error) {
      const { name } = task
      const detail = String(error)
      toast.error(t`Could not import ${name}: ${detail}`)
    }
  }
  return imported
}

// The chat that edits a schedule's instructions, and proposals from runs

export const ensureChatThread = async (scheduleId: string) => {
  const schedule = findSchedule(scheduleId)
  if (!schedule) return null
  if (findThread(schedule.chatThreadId)) return schedule.chatThreadId
  const dir = await ipc.scheduleDir(scheduleId)
  const latest = findSchedule(scheduleId)
  if (!latest) return null
  if (findThread(latest.chatThreadId)) return latest.chatThreadId
  const choice: ModelChoice = { ...latest.choice, access: 'autoEdits' }
  const { name } = latest
  const thread = newThreadRecord(choice, null, t`${name} instructions`, { scheduleId, role: 'chat' }, dir)
  useWorkspace.getState().addThread(thread)
  useSchedules.getState().update(scheduleId, { chatThreadId: thread.id })
  return thread.id
}

const ITEM_LABELS = { user: 'User', assistant: 'Assistant' } as const

const itemText = (item: ChatItem) => {
  switch (item.kind) {
    case 'user':
    case 'assistant':
      return `${ITEM_LABELS[item.kind]}:\n${item.text}`
    case 'tool':
      return `Tool ${item.name}: ${item.detail}${item.output ? `\n${item.output}` : ''}`
    case 'notice':
      return `Note: ${item.text}`
    case 'questions':
      return `Questions:\n${questionsSummary(item.questions, item.answers)}`
    case 'subThread':
    case 'memory':
      return ''
  }
}

const transcriptText = (items: Array<ChatItem>) => {
  const text = items.map(itemText).filter(Boolean).join('\n\n')
  return text.length > TRANSCRIPT_LIMIT ? text.slice(-TRANSCRIPT_LIMIT) : text
}

export const improveFromRun = async (scheduleId: string, runId: string) => {
  const run = findSchedule(scheduleId)?.history.find((candidate) => candidate.id === runId)
  const thread = findThread(run?.threadId ?? null)
  if (!thread) {
    toast.error(t`That run’s thread no longer exists`)
    return
  }
  try {
    const chatId = await ensureChatThread(scheduleId)
    if (!chatId) return
    const text = `${IMPROVE_PROMPT} ${PROPOSAL_RULE}\n\nThe run’s transcript (its last ${TRANSCRIPT_LIMIT.toLocaleString()} characters):\n\n<transcript>\n${transcriptText(thread.items)}\n</transcript>`
    submitPrompt(chatId, { text, images: [], attachments: [] })
  } catch (error) {
    const detail = String(error)
    toast.error(t`Could not ask for improvements: ${detail}`)
  }
}

export const resolveProposal = async (scheduleId: string, apply: boolean) => {
  try {
    await ipc.scheduleResolveProposal(scheduleId, apply)
    useSchedules.getState().bumpFiles(scheduleId)
  } catch (error) {
    const detail = String(error)
    toast.error(apply ? t`Could not apply the proposal: ${detail}` : t`Could not discard the proposal: ${detail}`)
  }
}

// Longest common subsequence over lines; instruction files are small enough for the quadratic table.
export const lineDiff = (before: string, after: string): Array<DiffLine> => {
  const a = before.split('\n')
  const b = after.split('\n')
  const lengths = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const row = lengths[i] as Array<number>
      const below = lengths[i + 1] as Array<number>
      row[j] = a[i] === b[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0)
    }
  }
  const lines: Array<DiffLine> = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i] ?? '' })
      i++
      j++
    } else if (j < b.length && (i === a.length || (lengths[i]?.[j + 1] ?? 0) >= (lengths[i + 1]?.[j] ?? 0))) {
      lines.push({ kind: 'added', text: b[j] ?? '' })
      j++
    } else {
      lines.push({ kind: 'removed', text: a[i] ?? '' })
      i++
    }
  }
  return lines
}

// Hooks

export const useScheduleFiles = (scheduleId: string) => {
  const version = useSchedules((state) => state.fileVersions[scheduleId] ?? 0)

  const [files, setFiles] = useState<ScheduleFiles | null>(null)

  useEffect(() => {
    let cancelled = false
    ipc
      .scheduleDir(scheduleId)
      .then(() => ipc.scheduleFiles(scheduleId))
      .then((next) => {
        if (!cancelled) setFiles(next)
      })
      .catch((error: unknown) => console.error('Could not read the schedule files', error))
    return () => {
      cancelled = true
    }
  }, [scheduleId, version])

  return files
}

export type RepeatPreview = { times: Array<number>; error: string | null }

export const useRepeatPreview = (repeat: Repeat, count = PREVIEW_COUNT) => {
  const key = JSON.stringify(repeat)

  const [preview, setPreview] = useState<RepeatPreview>({
    times: [],
    error: null
  })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => setTick((current) => current + 1), PREVIEW_REFRESH_MS)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    let cancelled = false
    const parsed = JSON.parse(key) as Repeat
    ipc
      .schedulePreview(parsed, count)
      .then((times) => {
        if (!cancelled) setPreview({ times, error: null })
      })
      .catch((error: unknown) => {
        if (!cancelled) setPreview({ times: [], error: String(error) })
      })
    return () => {
      cancelled = true
    }
  }, [key, count, tick])

  return preview
}
