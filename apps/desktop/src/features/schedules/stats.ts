import { STATS_DAYS } from './constants'
import type { OutcomeFilter, Schedule, ScheduleRun } from './types'

const DAY_MS = 86_400_000

export type RunStats = {
  runs: number
  // Of 100; null while no run has succeeded or failed.
  successRate: number | null
  averageMs: number | null
  // Over the runs whose cost is known.
  averageCost: number | null
}

const average = (values: ReadonlyArray<number>) =>
  values.length === 0 ? null : values.reduce((total, value) => total + value, 0) / values.length

const isJudged = (run: ScheduleRun) => run.status === 'done' || run.status === 'failed' || run.status === 'timedOut'

// Stopped and skipped runs say nothing about how well an automation works, so they are left out.
export const statsOf = (runs: ReadonlyArray<ScheduleRun>, now: number): RunStats => {
  const judged = runs.filter((run) => isJudged(run) && run.startedAt > now - STATS_DAYS * DAY_MS)
  const succeeded = judged.filter((run) => run.status === 'done').length
  return {
    runs: judged.length,
    successRate: judged.length === 0 ? null : Math.round((succeeded / judged.length) * 100),
    averageMs: average(judged.flatMap((run) => (run.endedAt === null ? [] : [run.endedAt - run.startedAt]))),
    averageCost: average(judged.flatMap((run) => (run.costUsd === null ? [] : [run.costUsd])))
  }
}

const matchesFilter = (run: ScheduleRun, outcome: OutcomeFilter) => {
  switch (outcome) {
    case 'all':
      return true
    case 'going':
      return run.status === 'running' || run.status === 'queued'
    case 'succeeded':
      return run.status === 'done'
    case 'failed':
      return run.status === 'failed' || run.status === 'timedOut'
    case 'stopped':
      return run.status === 'stopped'
    case 'skipped':
      return run.status === 'skipped'
  }
}

export type HistoryFilter = { scheduleId: string | null; outcome: OutcomeFilter; days: number | null }

export type HistoryEntry = { schedule: Schedule; run: ScheduleRun }

export const historyEntries = (
  schedules: ReadonlyArray<Schedule>,
  { scheduleId, outcome, days }: HistoryFilter,
  now: number
): Array<HistoryEntry> =>
  schedules
    .filter((schedule) => scheduleId === null || schedule.id === scheduleId)
    .flatMap((schedule) =>
      schedule.history
        .filter((run) => matchesFilter(run, outcome) && (days === null || run.startedAt > now - days * DAY_MS))
        .map((run) => ({ schedule, run }))
    )
    .sort((a, b) => b.run.startedAt - a.run.startedAt)
