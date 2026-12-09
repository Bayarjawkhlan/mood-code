import type { CommandOf, CommandResult, ErrorCode, InboxView, Outcome, ScheduleView } from '@mood-code/protocol'
import { useEnvironments } from '@/features/environments/store'
import { inboxOf } from '@/features/inbox/sections'
import { useSchedules } from '@/features/schedules/store'
import type { Schedule } from '@/features/schedules/types'
import { runNow, setScheduleEnabled } from '@/features/schedules/utils'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import { inboxView, isStale, repeatKey, toScheduleRunView, toScheduleView } from './schedule-views'
import type { RunContext } from './schedule-views'

type ScheduleCommand = CommandOf<
  'listSchedules' | 'getScheduleHistory' | 'runSchedule' | 'setScheduleEnabled' | 'markScheduleRead'
>

const ok = (result: CommandResult): Outcome => ({ status: 'ok', result })

const failure = (code: ErrorCode, message: string): Outcome => ({
  status: 'error',
  error: { code, message, retryable: false }
})

export const currentInbox = (now: number): InboxView =>
  inboxView(
    inboxOf(useWorkspace.getState().threads, useApprovals.getState().byThread, useQuestions.getState().byThread, now)
  )

const runContext = (): RunContext => {
  const approvals = useApprovals.getState().byThread
  const questions = useQuestions.getState().byThread
  const { environments } = useEnvironments.getState()
  return {
    isWaiting: (threadId) => (approvals[threadId]?.length ?? 0) > 0 || (questions[threadId]?.length ?? 0) > 0,
    environmentName: (environmentId) =>
      environments.find((environment) => environment.id === environmentId)?.name ?? environmentId
  }
}

const nextRuns = new Map<string, { at: number | null }>()
// The publisher asks on every busy tick, so one lookup per repeat is shared until it answers.
const asking = new Map<string, Promise<number | null>>()

const nextRunAt = async (schedule: Schedule, now: number) => {
  const key = repeatKey(schedule)
  const cached = nextRuns.get(key)
  if (!isStale(cached, now)) return cached?.at ?? null
  const pending =
    asking.get(key) ??
    ipc
      .schedulePreview(schedule.repeat, 1)
      .then((times) => times[0] ?? null)
      .catch(() => null)
      .then((at) => {
        nextRuns.set(key, { at })
        asking.delete(key)
        return at
      })
  asking.set(key, pending)
  return pending
}

export const scheduleViews = async (): Promise<Array<ScheduleView>> => {
  const now = Date.now()
  const { schedules } = useSchedules.getState()
  const times = await Promise.all(schedules.map((schedule) => nextRunAt(schedule, now)))
  const context = runContext()
  return schedules.map((schedule, index) => toScheduleView(schedule, times[index] ?? null, context))
}

const findSchedule = (scheduleId: string) =>
  useSchedules.getState().schedules.find((schedule) => schedule.id === scheduleId)

const noSchedule = (scheduleId: string) => failure('notFound', `No schedule ${scheduleId}`)

export const handleScheduleCommand = async (command: ScheduleCommand): Promise<Outcome> => {
  switch (command.type) {
    case 'listSchedules':
      return ok({ type: 'listSchedules', schedules: await scheduleViews() })
    case 'getScheduleHistory': {
      const schedule = findSchedule(command.scheduleId)
      if (!schedule) return noSchedule(command.scheduleId)
      const context = runContext()
      return ok({
        type: 'getScheduleHistory',
        schedule: toScheduleView(schedule, await nextRunAt(schedule, Date.now()), context),
        runs: schedule.history.map((run) => toScheduleRunView(run, context))
      })
    }
    case 'runSchedule': {
      const schedule = findSchedule(command.scheduleId)
      if (!schedule) return noSchedule(command.scheduleId)
      if (schedule.history.some((run) => run.status === 'running')) {
        return failure('invalidState', 'The previous run is still going.')
      }
      return ok({ type: 'runSchedule', threadId: await runNow(schedule.id) })
    }
    case 'setScheduleEnabled':
      if (!findSchedule(command.scheduleId)) return noSchedule(command.scheduleId)
      setScheduleEnabled(command.scheduleId, command.enabled)
      return ok({ type: 'setScheduleEnabled' })
    case 'markScheduleRead':
      if (!findSchedule(command.scheduleId)) return noSchedule(command.scheduleId)
      useSchedules.getState().update(command.scheduleId, { unread: false })
      return ok({ type: 'markScheduleRead' })
  }
}
