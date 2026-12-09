import type { ScheduleRunView, ScheduleView } from '@mood-code/protocol'
import { create } from 'zustand'

type SchedulesState = { schedules: ScheduleView[] | null; runs: Record<string, ScheduleRunView[]> }

export const useSchedules = create<SchedulesState>(() => ({ schedules: null, runs: {} }))

export function setSchedules(schedules: ScheduleView[]) {
  useSchedules.setState({ schedules })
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
  useSchedules.setState({ schedules: null, runs: {} })
}

export function useSchedule(id: string) {
  return useSchedules((state) => state.schedules?.find((schedule) => schedule.id === id))
}
