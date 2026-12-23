import type { Thread } from '@/features/workspace/types'
import { isSameScope } from './rule-scope'
import { useSchedules } from './store'
import type { ScheduleDraft } from './types'

// A test of values that are still being edited, by run id. A restart ends the run, so it is not saved.
export const drafts = new Map<string, ScheduleDraft>()

const runningAs = (thread: Pick<Thread, 'id' | 'schedule'>) => {
  if (thread.schedule?.role !== 'run') return null
  const { scheduleId } = thread.schedule
  const schedule = useSchedules.getState().schedules.find((candidate) => candidate.id === scheduleId)
  const run = schedule?.history.find((entry) => entry.threadId === thread.id && entry.status === 'running')
  return schedule && run ? { schedule, run } : null
}

// The automation a thread is a run of right now.
export const activeAutomationOf = (thread: Pick<Thread, 'id' | 'schedule'>) => runningAs(thread)?.schedule ?? null

// The automation whose always-allow rules apply to a thread. A test with another place, agent or access gets none.
export const rulesAutomationOf = (thread: Pick<Thread, 'id' | 'schedule'>) => {
  const active = runningAs(thread)
  if (!active) return null
  const draft = drafts.get(active.run.id)
  return draft && !isSameScope(draft, active.schedule) ? null : active.schedule
}
