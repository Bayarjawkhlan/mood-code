import type { AutomationBotTrigger, AutomationDetail, ScheduleRunView, ScheduleView } from '@mood-code/protocol'
import { create } from 'zustand'

type SchedulesState = {
  schedules: ScheduleView[] | null
  allPaused: boolean
  runs: Record<string, ScheduleRunView[]>
  details: Record<string, AutomationDetail>
  botTriggers: AutomationBotTrigger[]
}

const EMPTY: SchedulesState = { schedules: null, allPaused: false, runs: {}, details: {}, botTriggers: [] }

export const useSchedules = create<SchedulesState>(() => EMPTY)

export function setSchedules(schedules: ScheduleView[], allPaused: boolean) {
  useSchedules.setState({ schedules, allPaused })
}

export function setAutomationDetail(detail: AutomationDetail) {
  useSchedules.setState((state) => ({ details: { ...state.details, [detail.schedule.id]: detail } }))
}

export function setScheduleHistory(schedule: ScheduleView, runs: ScheduleRunView[]) {
  useSchedules.setState((state) => ({
    schedules: state.schedules?.map((candidate) => (candidate.id === schedule.id ? schedule : candidate)) ?? null,
    runs: { ...state.runs, [schedule.id]: runs }
  }))
}

export function patchSchedule(id: string, patch: Partial<ScheduleView>) {
  useSchedules.setState((state) => ({
    schedules: state.schedules?.map((schedule) => (schedule.id === id ? { ...schedule, ...patch } : schedule)) ?? null
  }))
}

export function resetSchedules() {
  useSchedules.setState(EMPTY)
}

export function useSchedule(id: string) {
  return useSchedules((state) => state.schedules?.find((schedule) => schedule.id === id))
}
