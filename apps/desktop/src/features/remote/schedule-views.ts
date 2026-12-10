import type { InboxView, ScheduleRunView, ScheduleView } from '@mood-code/protocol'
import type { Inbox } from '@/features/inbox/types'
import type { Schedule, ScheduleRun } from '@/features/schedules/types'

export const inboxView = (inbox: Inbox): InboxView => {
  const entries = (section: keyof Inbox) =>
    inbox[section].map(({ thread, reason }) => ({ threadId: thread.id, reason }))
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

export const toScheduleRunView = (run: ScheduleRun, context: RunContext): ScheduleRunView => ({
  id: run.id,
  threadId: run.threadId,
  startedAt: run.startedAt,
  endedAt: run.endedAt,
  status: run.status,
  late: run.late,
  needsYou: run.status === 'running' && run.threadId !== null && context.isWaiting(run.threadId),
  reason: run.reason,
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

export const repeatKey = (schedule: Pick<Schedule, 'repeat'>) => JSON.stringify(schedule.repeat)

// A cached next run holds until its time passes; a repeat with no next run (Manual) never goes stale.
export const isStale = (cached: { at: number | null } | undefined, now: number) =>
  cached === undefined || (cached.at !== null && cached.at <= now)
