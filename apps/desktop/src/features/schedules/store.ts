import { create } from 'zustand'
import type { ModelChoice } from '@/features/models/types'
import { defaultInstanceId, parseChoice } from '@/features/models/utils'
import type { Thread } from '@/features/workspace/types'
import type { Repeat } from '@/lib/ipc'
import { DEFAULT_RUN_CARD_WIDTH, HISTORY_LIMIT, SCHEDULE_TABS } from './constants'
import type { RunStatus, Schedule, ScheduleRun, ScheduleTab, SchedulesView } from './types'

type SchedulesStore = {
  schedules: Array<Schedule>
  view: SchedulesView
  runCardWidth: number
  // Bumped when a schedule's folder changes on disk; not persisted.
  fileVersions: Record<string, number>
  // The schedule open on the Schedules page; its runs are read there, so they never mark it unread. Not persisted.
  viewingScheduleId: string | null
  // The run thread in the run card on screen, so its turns end read. Not persisted.
  shownRunThreadId: string | null
  // The run each schedule is improving from right now, by schedule id. Not persisted.
  improving: Record<string, string>
  isCreateOpen: boolean
  // The create dialog opens with its Use template menu already open.
  createWithTemplate: boolean
  add: (schedule: Schedule) => void
  update: (id: string, patch: Partial<Omit<Schedule, 'id'>>) => void
  remove: (id: string) => void
  addRun: (id: string, run: ScheduleRun) => void
  updateRun: (id: string, runId: string, patch: Partial<Omit<ScheduleRun, 'id'>>) => void
  bumpFiles: (id: string) => void
  setViewingSchedule: (viewingScheduleId: string | null) => void
  setShownRunThread: (shownRunThreadId: string | null) => void
  setImproving: (scheduleId: string, runId: string | null) => void
  openSchedule: (scheduleId: string) => void
  setTab: (tab: ScheduleTab) => void
  openRun: (runId: string | null) => void
  showRun: (scheduleId: string, runId: string) => void
  setRunCardWidth: (runCardWidth: number) => void
  setCreateOpen: (isCreateOpen: boolean, createWithTemplate?: boolean) => void
}

const CLOSED_VIEW: SchedulesView = { scheduleId: null, tab: 'detail', runId: null }

const changeSchedule = (schedules: Array<Schedule>, id: string, change: (schedule: Schedule) => Schedule) =>
  schedules.map((schedule) => (schedule.id === id ? change(schedule) : schedule))

export const useSchedules = create<SchedulesStore>()((set) => ({
  schedules: [],
  view: CLOSED_VIEW,
  runCardWidth: DEFAULT_RUN_CARD_WIDTH,
  fileVersions: {},
  viewingScheduleId: null,
  shownRunThreadId: null,
  improving: {},
  isCreateOpen: false,
  createWithTemplate: false,
  add: (schedule) => set((state) => ({ schedules: [schedule, ...state.schedules] })),
  update: (id, patch) =>
    set((state) => ({
      schedules: changeSchedule(state.schedules, id, (schedule) => ({
        ...schedule,
        ...patch
      }))
    })),
  remove: (id) =>
    set((state) => ({
      schedules: state.schedules.filter((schedule) => schedule.id !== id),
      view: state.view.scheduleId === id ? CLOSED_VIEW : state.view
    })),
  addRun: (id, run) =>
    set((state) => ({
      schedules: changeSchedule(state.schedules, id, (schedule) => ({
        ...schedule,
        history: [run, ...schedule.history].slice(0, HISTORY_LIMIT)
      }))
    })),
  updateRun: (id, runId, patch) =>
    set((state) => ({
      schedules: changeSchedule(state.schedules, id, (schedule) => ({
        ...schedule,
        history: schedule.history.map((run) => (run.id === runId ? { ...run, ...patch } : run))
      }))
    })),
  bumpFiles: (id) =>
    set((state) => ({
      fileVersions: {
        ...state.fileVersions,
        [id]: (state.fileVersions[id] ?? 0) + 1
      }
    })),
  setViewingSchedule: (viewingScheduleId) => set({ viewingScheduleId }),
  setShownRunThread: (shownRunThreadId) => set({ shownRunThreadId }),
  setImproving: (scheduleId, runId) =>
    set((state) => {
      const { [scheduleId]: _previous, ...rest } = state.improving
      return { improving: runId === null ? rest : { ...rest, [scheduleId]: runId } }
    }),
  openSchedule: (scheduleId) =>
    set((state) => (state.view.scheduleId === scheduleId ? {} : { view: { scheduleId, tab: 'detail', runId: null } })),
  setTab: (tab) => set((state) => ({ view: { ...state.view, tab } })),
  openRun: (runId) => set((state) => ({ view: { ...state.view, runId } })),
  showRun: (scheduleId, runId) => set({ view: { scheduleId, tab: 'history', runId } }),
  setRunCardWidth: (runCardWidth) => set({ runCardWidth }),
  setCreateOpen: (isCreateOpen, createWithTemplate = false) => set({ isCreateOpen, createWithTemplate })
}))

export const schedulesSnapshot = () => {
  const { schedules, view, runCardWidth } = useSchedules.getState()
  return { schedules, view, runCardWidth }
}

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const isClock = (hour: unknown, minute: unknown) =>
  Number.isInteger(hour) &&
  Number.isInteger(minute) &&
  (hour as number) >= 0 &&
  (hour as number) < 24 &&
  (minute as number) >= 0 &&
  (minute as number) < 60

// Null for a corrupt repeat, which pauses the schedule instead of turning it into a silent Manual one.
const parseRepeat = (raw: unknown): Repeat | null => {
  if (!isRecord(raw)) return null
  const { hour, minute, weekday } = raw
  switch (raw.type) {
    case 'hourly':
      return isClock(0, minute) ? { type: 'hourly', minute: minute as number } : null
    case 'daily':
    case 'weekdays':
      return isClock(hour, minute) ? { type: raw.type, hour: hour as number, minute: minute as number } : null
    case 'weekly':
      return isClock(hour, minute) && Number.isInteger(weekday) && (weekday as number) >= 0 && (weekday as number) < 7
        ? {
            type: 'weekly',
            weekday: weekday as number,
            hour: hour as number,
            minute: minute as number
          }
        : null
    case 'custom':
      return typeof raw.cron === 'string' ? { type: 'custom', cron: raw.cron } : null
    case 'manual':
      return { type: 'manual' }
    default:
      return null
  }
}

const FALLBACK_CHOICE: ModelChoice = {
  instanceId: defaultInstanceId('claude'),
  model: null,
  effort: null,
  fast: false,
  ultracode: false,
  access: 'auto'
}

const RUN_STATUSES: ReadonlyArray<RunStatus> = ['running', 'done', 'failed', 'stopped', 'skipped']

const TAB_IDS: ReadonlyArray<ScheduleTab> = SCHEDULE_TABS.map((tab) => tab.id)

const stringOr = <T>(value: unknown, fallback: T) => (typeof value === 'string' ? value : fallback)

const numberOr = <T>(value: unknown, fallback: T) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

// A run cannot outlive the app; one saved as running ends the way its thread was restored.
const parseRun = (raw: unknown, threads: ReadonlyMap<string, Thread>): ScheduleRun | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  const threadId = typeof raw.threadId === 'string' ? raw.threadId : null
  const startedAt = numberOr(raw.startedAt, Date.now())
  const saved = RUN_STATUSES.find((status) => status === raw.status) ?? 'failed'
  const thread = threadId ? threads.get(threadId) : undefined
  const status = saved === 'running' ? (thread?.lastTurnStatus ?? 'stopped') : saved
  return {
    id: raw.id,
    threadId,
    dueAt: numberOr(raw.dueAt, startedAt),
    startedAt,
    endedAt: numberOr(raw.endedAt, saved === 'running' ? (thread?.lastTurnEndedAt ?? startedAt) : null),
    status,
    late: raw.late === true,
    reason: typeof raw.reason === 'string' ? raw.reason : null,
    environmentId: stringOr(raw.environmentId, null)
  }
}

// A schedule with an unreadable agent choice or repeat is kept but paused, so the owner can fix it in the edit dialog.
const parseSchedule = (raw: unknown, threads: ReadonlyMap<string, Thread>): Schedule | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null
  const choice = parseChoice(raw.choice)
  const repeat = parseRepeat(raw.repeat)
  const createdAt = numberOr(raw.createdAt, Date.now())
  const improveThreadId =
    typeof raw.improveThreadId === 'string' && threads.has(raw.improveThreadId) ? raw.improveThreadId : null
  return {
    id: raw.id,
    name: raw.name,
    description: typeof raw.description === 'string' ? raw.description : '',
    folder: typeof raw.folder === 'string' && raw.folder.startsWith('/') ? raw.folder : null,
    runsOn: stringOr(raw.runsOn, null),
    choice: choice ?? FALLBACK_CHOICE,
    repeat: repeat ?? { type: 'manual' },
    enabled: raw.enabled === true && choice !== null && repeat !== null,
    suggestImprovements: raw.suggestImprovements === true,
    anchorAt: numberOr(raw.anchorAt, createdAt),
    improveThreadId,
    unread: raw.unread === true,
    createdAt,
    history: Array.isArray(raw.history)
      ? raw.history.map((run) => parseRun(run, threads)).filter((run): run is ScheduleRun => run !== null)
      : []
  }
}

const parseView = (raw: unknown, schedules: Array<Schedule>): SchedulesView => {
  if (!isRecord(raw)) return CLOSED_VIEW
  const schedule = schedules.find((candidate) => candidate.id === raw.scheduleId)
  if (!schedule) return CLOSED_VIEW
  const run = schedule.history.find((candidate) => candidate.id === raw.runId && candidate.threadId !== null)
  return {
    scheduleId: schedule.id,
    tab: TAB_IDS.find((tab) => tab === raw.tab) ?? 'detail',
    runId: run?.id ?? null
  }
}

// False when there was nothing readable to hydrate.
export const hydrateSchedules = (data: unknown, threads: Array<Thread>) => {
  if (!isRecord(data) || !Array.isArray(data.schedules)) return false
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  const schedules = data.schedules
    .map((raw) => parseSchedule(raw, byId))
    .filter((schedule): schedule is Schedule => schedule !== null)
  useSchedules.setState({
    schedules,
    view: parseView(data.view, schedules),
    runCardWidth: numberOr(data.runCardWidth, DEFAULT_RUN_CARD_WIDTH)
  })
  return true
}
