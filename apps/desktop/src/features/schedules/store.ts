import { t } from '@lingui/core/macro'
import { create } from 'zustand'
import type { Thread } from '@/features/workspace/types'
import type { AutomationStatus } from '@/lib/ipc'
import { isRecord, numberOr } from '@/lib/parse'
import { DEFAULT_RUN_CARD_WIDTH, HISTORY_LIMIT, SCHEDULE_SORTS, SCHEDULE_TABS } from './constants'
import { parseSchedule } from './parse'
import type { Schedule, ScheduleDraft, ScheduleRun, ScheduleSort, ScheduleTab, SchedulesView } from './types'

// `saved` is what the draft is compared with; `isNew` holds until the first real save, even when a test made it exist.
export type ScheduleEditor = {
  scheduleId: string | null
  isNew: boolean
  draft: ScheduleDraft
  saved: ScheduleDraft
  testRunId: string | null
}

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
  // Not persisted, but kept while another page is open so nothing typed is lost.
  editor: ScheduleEditor | null
  isGalleryOpen: boolean
  isHistoryOpen: boolean
  // Holds every trigger back while each automation keeps its own switch.
  isAllPaused: boolean
  sort: ScheduleSort
  isGrouped: boolean
  // When each automation fires next, by id (Unix ms). Not persisted.
  nextTimes: Record<string, number>
  // The GitHub poller and the web call listener. Not persisted.
  status: AutomationStatus | null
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
  openEditor: (editor: ScheduleEditor | null) => void
  changeEditor: (patch: Partial<ScheduleEditor>) => void
  changeDraft: (patch: Partial<ScheduleDraft>) => void
  openGallery: (isGalleryOpen: boolean) => void
  openHistory: (isHistoryOpen: boolean) => void
  setAllPaused: (isAllPaused: boolean) => void
}

const CLOSED_VIEW: SchedulesView = { scheduleId: null, tab: 'detail', runId: null }

const CLOSED_PAGES = { editor: null, isGalleryOpen: false, isHistoryOpen: false }

const changeSchedule = (schedules: Array<Schedule>, id: string, change: (schedule: Schedule) => Schedule) =>
  schedules.map((schedule) => (schedule.id === id ? change(schedule) : schedule))

// A run that is still waiting or going is never the one that makes room.
const keepRecent = (history: Array<ScheduleRun>) =>
  history.length <= HISTORY_LIMIT
    ? history
    : history.filter((run, index) => index < HISTORY_LIMIT || run.status === 'running' || run.status === 'queued')

export const useSchedules = create<SchedulesStore>()((set) => ({
  schedules: [],
  view: CLOSED_VIEW,
  runCardWidth: DEFAULT_RUN_CARD_WIDTH,
  fileVersions: {},
  viewingScheduleId: null,
  shownRunThreadId: null,
  improving: {},
  editor: null,
  isGalleryOpen: false,
  isHistoryOpen: false,
  isAllPaused: false,
  sort: 'next',
  isGrouped: false,
  nextTimes: {},
  status: null,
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
        history: keepRecent([run, ...schedule.history])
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
    set((state) => ({
      ...CLOSED_PAGES,
      ...(state.view.scheduleId === scheduleId ? {} : { view: { scheduleId, tab: 'detail', runId: null } })
    })),
  setTab: (tab) => set((state) => ({ view: { ...state.view, tab } })),
  openRun: (runId) => set((state) => ({ view: { ...state.view, runId } })),
  showRun: (scheduleId, runId) => set({ ...CLOSED_PAGES, view: { scheduleId, tab: 'history', runId } }),
  setRunCardWidth: (runCardWidth) => set({ runCardWidth }),
  openEditor: (editor) => set({ editor, isGalleryOpen: false, isHistoryOpen: false }),
  changeEditor: (patch) => set((state) => (state.editor ? { editor: { ...state.editor, ...patch } } : state)),
  changeDraft: (patch) =>
    set((state) =>
      state.editor ? { editor: { ...state.editor, draft: { ...state.editor.draft, ...patch } } } : state
    ),
  openGallery: (isGalleryOpen) => set({ isGalleryOpen, editor: null, isHistoryOpen: false }),
  openHistory: (isHistoryOpen) => set({ isHistoryOpen, editor: null, isGalleryOpen: false }),
  setAllPaused: (isAllPaused) => set({ isAllPaused })
}))

export const PERSISTED_SCHEDULE_KEYS = ['schedules', 'isAllPaused', 'sort', 'isGrouped'] as const

export const schedulesSnapshot = () => {
  const { schedules, view, runCardWidth, isAllPaused, sort, isGrouped } = useSchedules.getState()
  return { schedules, view, runCardWidth, isAllPaused, sort, isGrouped }
}

const SORT_IDS: ReadonlyArray<ScheduleSort> = SCHEDULE_SORTS.map((sort) => sort.id)

const TAB_IDS: ReadonlyArray<ScheduleTab> = SCHEDULE_TABS.map((tab) => tab.id)

const parseView = (raw: unknown, schedules: Array<Schedule>): SchedulesView => {
  if (!isRecord(raw)) return CLOSED_VIEW
  const schedule = schedules.find((candidate) => candidate.id === raw.scheduleId)
  if (!schedule) return CLOSED_VIEW
  const run = schedule.history.find((candidate) => candidate.id === raw.runId)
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
  const broken = t`Part of it could not be read. Open it, check what starts it and save it.`
  const schedules = data.schedules
    .map((raw) => parseSchedule(raw, byId, broken))
    .filter((schedule) => schedule !== null)
  useSchedules.setState({
    schedules,
    view: parseView(data.view, schedules),
    runCardWidth: numberOr(data.runCardWidth, DEFAULT_RUN_CARD_WIDTH),
    isAllPaused: data.isAllPaused === true,
    sort: SORT_IDS.find((sort) => sort === data.sort) ?? 'next',
    isGrouped: data.isGrouped === true
  })
  return true
}
