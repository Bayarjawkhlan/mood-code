import type { CommandOf, InboxView, Outcome, ScheduleView } from '@mood-code/protocol'
import { useEnvironments } from '@/features/environments/store'
import { inboxOf } from '@/features/inbox/sections'
import { jobThreadStates, jobsWithoutThread } from '@/features/jobs/rules'
import { useJobs } from '@/features/jobs/store'
import { scheduleStatusLabel } from '@/features/schedules/labels'
import { nextTimeOf } from '@/features/schedules/next-times'
import { isRunGoing, runNow, threadOfRun } from '@/features/schedules/runs'
import { useSchedules } from '@/features/schedules/store'
import type { Schedule } from '@/features/schedules/types'
import { applyScheduleEnabled } from '@/features/schedules/utils'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { useWorkspace } from '@/features/workspace/store'
import { projectIdOf } from './automation-views'
import { failure, ok } from './lookup'
import { inboxView, toScheduleRunView, toScheduleView } from './schedule-views'
import type { RunContext } from './schedule-views'

type ScheduleCommand = CommandOf<
  'listSchedules' | 'getScheduleHistory' | 'runSchedule' | 'setScheduleEnabled' | 'markScheduleRead'
>

export const currentInbox = (now: number): InboxView => {
  const { threads } = useWorkspace.getState()
  const { jobs, views } = useJobs.getState()
  const states = jobThreadStates(jobs, views)
  const byThread = new Map(
    jobs.flatMap(({ id, threadId }) =>
      threadId !== null && states.get(threadId) === 'needsYou' ? [[threadId, id]] : []
    )
  )
  return inboxView(inboxOf(threads, useApprovals.getState().byThread, useQuestions.getState().byThread, now, states), {
    byThread,
    alone: jobsWithoutThread(jobs, views, threads).map(({ job }) => job.id)
  })
}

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

const withFacts = (view: ScheduleView, schedule: Schedule): ScheduleView => ({
  ...view,
  when: scheduleStatusLabel(schedule, useSchedules.getState().schedules),
  ...(schedule.problem !== null && { problem: schedule.problem }),
  ...projectIdOf(schedule, useWorkspace.getState().projects)
})

export const scheduleViewOf = async (schedule: Schedule) =>
  withFacts(toScheduleView(schedule, await nextTimeOf(schedule, Date.now()), runContext()), schedule)

export const scheduleViews = async (): Promise<Array<ScheduleView>> => {
  const now = Date.now()
  const { schedules } = useSchedules.getState()
  const times = await Promise.all(schedules.map((schedule) => nextTimeOf(schedule, now)))
  const context = runContext()
  return schedules.map((schedule, index) =>
    withFacts(toScheduleView(schedule, times[index] ?? null, context), schedule)
  )
}

export const allPaused = () => (useSchedules.getState().isAllPaused ? { allPaused: true } : {})

export const findSchedule = (scheduleId: string) =>
  useSchedules.getState().schedules.find((schedule) => schedule.id === scheduleId)

export const noSchedule = (scheduleId: string) => failure('notFound', `No schedule ${scheduleId}`)

export const handleScheduleCommand = async (command: ScheduleCommand): Promise<Outcome> => {
  switch (command.type) {
    case 'listSchedules':
      return ok({ type: 'listSchedules', schedules: await scheduleViews(), ...allPaused() })
    case 'getScheduleHistory': {
      const schedule = findSchedule(command.scheduleId)
      if (!schedule) return noSchedule(command.scheduleId)
      const context = runContext()
      return ok({
        type: 'getScheduleHistory',
        schedule: await scheduleViewOf(schedule),
        runs: schedule.history.map((run) => toScheduleRunView(run, context))
      })
    }
    case 'runSchedule': {
      const schedule = findSchedule(command.scheduleId)
      if (!schedule) return noSchedule(command.scheduleId)
      if (isRunGoing(schedule)) {
        return failure('invalidState', 'The previous run is still going.')
      }
      return ok({ type: 'runSchedule', threadId: await threadOfRun(schedule.id, runNow(schedule.id)) })
    }
    case 'setScheduleEnabled': {
      if (!findSchedule(command.scheduleId)) return noSchedule(command.scheduleId)
      const problem = applyScheduleEnabled(command.scheduleId, command.enabled)
      return problem === null ? ok({ type: 'setScheduleEnabled' }) : failure('invalidState', problem)
    }
    case 'markScheduleRead':
      if (!findSchedule(command.scheduleId)) return noSchedule(command.scheduleId)
      useSchedules.getState().update(command.scheduleId, { unread: false })
      return ok({ type: 'markScheduleRead' })
  }
}
