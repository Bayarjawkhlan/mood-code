import type { Thread } from '@/features/workspace/types'
import { useSchedules } from './store'

// The automation a thread is a run of right now; its owner's standing permissions apply only that long.
export const activeAutomationOf = (thread: Pick<Thread, 'id' | 'schedule'>) => {
  if (thread.schedule?.role !== 'run') return null
  const { scheduleId } = thread.schedule
  const schedule = useSchedules.getState().schedules.find((candidate) => candidate.id === scheduleId)
  return schedule?.history.some((run) => run.threadId === thread.id && run.status === 'running') ? schedule : null
}
