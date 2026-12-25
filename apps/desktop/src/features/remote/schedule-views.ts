import { t } from '@lingui/core/macro'
import type { InboxView, ScheduleRunView, ScheduleView } from '@mood-code/protocol'
import type { Inbox } from '@/features/inbox/types'
import type { RunStatus, Schedule, ScheduleRun } from '@/features/schedules/types'

export const inboxView = (inbox: Inbox): InboxView => {
  // The phone app does not know jobs. Most that need the user have not failed, they wait for a decision.
  const entries = (section: keyof Inbox) =>
    inbox[section].map(({ thread, reason }) => ({
      threadId: thread.id,
      reason: reason === 'job' ? ('question' as const) : reason
    }))
  return {
    needsYou: entries('needsYou'),
    working: entries('working'),
    unread: entries('unread'),
    count: inbox.needsYou.length + inbox.unread.length
  }
}

export type RunContext = {
  isWaiting: (threadId: string) => boolean
  environmentName: (environmentId: string) => string
}

// The phone knows five outcomes, so the newer ones are sent as the nearest of them with the reason in words.
export const phoneStatus = (status: RunStatus): ScheduleRunView['status'] => {
  switch (status) {
    case 'queued':
      return 'running'
    case 'timedOut':
      return 'failed'
    default:
      return status
  }
}

const phoneReason = (run: ScheduleRun) =>
  run.reason ?? (run.status === 'timedOut' ? t`ran out of time` : run.status === 'queued' ? t`waiting to start` : null)

export const toScheduleRunView = (run: ScheduleRun, context: RunContext): ScheduleRunView => ({
  id: run.id,
  threadId: run.threadId,
  startedAt: run.startedAt,
  endedAt: run.endedAt,
  status: phoneStatus(run.status),
  late: run.late,
  needsYou: run.status === 'running' && run.threadId !== null && context.isWaiting(run.threadId),
  reason: phoneReason(run),
  ...(run.environmentId !== null && { environmentName: context.environmentName(run.environmentId) })
})

export const toScheduleView = (schedule: Schedule, nextRunAt: number | null, context: RunContext): ScheduleView => {
  const lastRun = schedule.history[0]
  return {
    id: schedule.id,
    name: schedule.name,
    description: schedule.description,
    enabled: schedule.enabled,
    nextRunAt: schedule.enabled ? nextRunAt : null,
    unread: schedule.unread,
    lastRun: lastRun ? toScheduleRunView(lastRun, context) : null,
    runCount: schedule.history.length
  }
}
