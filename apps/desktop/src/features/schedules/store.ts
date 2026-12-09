import { create } from 'zustand'
import type { ModelChoice } from '@/features/models/types'
import { defaultInstanceId, parseChoice } from '@/features/models/utils'
import type { Thread } from '@/features/workspace/types'
import type { Repeat } from '@/lib/ipc'
import { HISTORY_LIMIT } from './constants'
import type { RunStatus, Schedule, ScheduleRun } from './types'

type SchedulesStore = {
  schedules: Array<Schedule>
  // Bumped when a schedule's folder changes on disk; not persisted.
  fileVersions: Record<string, number>
  // The schedule whose page is on screen; its runs are read there, so they never mark it unread. Not persisted.
  viewingScheduleId: string | null
  isCreateOpen: boolean
  add: (schedule: Schedule) => void
  update: (id: string, patch: Partial<Omit<Schedule, 'id'>>) => void
  remove: (id: string) => void
  addRun: (id: string, run: ScheduleRun) => void
  updateRun: (id: string, runId: string, patch: Partial<Omit<ScheduleRun, 'id'>>) => void
  bumpFiles: (id: string) => void
  setViewingSchedule: (viewingScheduleId: string | null) => void
  setCreateOpen: (isCreateOpen: boolean) => void
}

const changeSchedule = (schedules: Array<Schedule>, id: string, change: (schedule: Schedule) => Schedule) =>
  schedules.map((schedule) => (schedule.id === id ? change(schedule) : schedule))

export const useSchedules = create<SchedulesStore>()((set) => ({
  schedules: [],
  fileVersions: {},
  viewingScheduleId: null,
  isCreateOpen: false,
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
      schedules: state.schedules.filter((schedule) => schedule.id !== id)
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
  setCreateOpen: (isCreateOpen) => set({ isCreateOpen })
}))

export const schedulesSnapshot = () => ({
  schedules: useSchedules.getState().schedules
})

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
    reason: typeof raw.reason === 'string' ? raw.reason : null
  }
}

// A schedule with an unreadable agent choice or repeat is kept but paused, so the owner can fix it in the edit dialog.
const parseSchedule = (raw: unknown, threads: ReadonlyMap<string, Thread>): Schedule | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null
  const choice = parseChoice(raw.choice)
  const repeat = parseRepeat(raw.repeat)
  const createdAt = numberOr(raw.createdAt, Date.now())
  const chatThreadId = typeof raw.chatThreadId === 'string' && threads.has(raw.chatThreadId) ? raw.chatThreadId : null
  return {
    id: raw.id,
    name: raw.name,
    description: typeof raw.description === 'string' ? raw.description : '',
    folder: typeof raw.folder === 'string' && raw.folder.startsWith('/') ? raw.folder : null,
    choice: choice ?? FALLBACK_CHOICE,
    repeat: repeat ?? { type: 'manual' },
    enabled: raw.enabled === true && choice !== null && repeat !== null,
    suggestImprovements: raw.suggestImprovements === true,
    anchorAt: numberOr(raw.anchorAt, createdAt),
    chatThreadId,
    unread: raw.unread === true,
    createdAt,
    history: Array.isArray(raw.history)
      ? raw.history.map((run) => parseRun(run, threads)).filter((run): run is ScheduleRun => run !== null)
      : []
  }
}

export const hydrateSchedules = (data: unknown, threads: Array<Thread>) => {
  if (!isRecord(data) || !Array.isArray(data.schedules)) return
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  const schedules = data.schedules
    .map((raw) => parseSchedule(raw, byId))
    .filter((schedule): schedule is Schedule => schedule !== null)
  useSchedules.setState({ schedules })
}
