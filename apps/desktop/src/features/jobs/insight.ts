import type { Job, JobView } from './types'

const WEEKS = 8

const PASSES = new Set(['checkPassed', 'reviewPassed'])

const SETBACKS = new Set(['checkFailed', 'reviewChanges', 'sentBack', 'reopened'])

export type JobStats = {
  count: number
  // Jobs a check or a review has judged, and how many of them nobody sent back.
  judged: number
  firstTime: number
  // Half of the jobs took less than this from their start to Done.
  medianMs: number | null
  averageCost: number | null
}

export type Insight = {
  total: JobStats
  weeks: Array<{ start: number; count: number }>
  byRecipe: Array<{ id: string; stats: JobStats }>
  byAgent: Array<{ id: string | null; stats: JobStats }>
}

const mondayOf = (time: number) => {
  const date = new Date(time)
  date.setHours(0, 0, 0, 0)
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  return date
}

const finishedAt = (job: Job, view: JobView | undefined) => {
  if (job.phase.kind === 'finished') {
    const { how, at } = job.phase
    return how === 'accepted' || how === 'merged' ? at : null
  }
  return view?.group === 'finished' && job.handIn !== null ? job.endedAt : null
}

const median = (values: ReadonlyArray<number>) => {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle]
  if (upper === undefined) return null
  return sorted.length % 2 === 1 ? upper : (upper + (sorted[middle - 1] ?? upper)) / 2
}

const statsOf = (jobs: ReadonlyArray<Job>): JobStats => {
  const judged = jobs.filter(({ timeline }) =>
    timeline.some(({ kind }) => PASSES.has(kind) || kind === 'checkFailed' || kind === 'reviewChanges')
  )
  const costs = jobs.flatMap(({ facts }) => facts?.costUsd ?? [])
  return {
    count: jobs.length,
    judged: judged.length,
    firstTime: judged.filter(({ timeline }) => !timeline.some(({ kind }) => SETBACKS.has(kind))).length,
    medianMs: median(
      jobs.flatMap(({ startedAt, endedAt }) =>
        startedAt !== null && endedAt !== null && endedAt > startedAt ? [endedAt - startedAt] : []
      )
    ),
    averageCost: costs.length === 0 ? null : costs.reduce((sum, cost) => sum + cost, 0) / costs.length
  }
}

const grouped = <Id>(jobs: ReadonlyArray<Job>, idOf: (job: Job) => Id) => {
  const groups = new Map<Id, Array<Job>>()
  for (const job of jobs) {
    const id = idOf(job)
    const known = groups.get(id)
    if (known) known.push(job)
    else groups.set(id, [job])
  }
  return [...groups].map(([id, own]) => ({ id, stats: statsOf(own) })).toSorted((a, b) => b.stats.count - a.stats.count)
}

type InsightInput = {
  jobs: ReadonlyArray<Job>
  views: ReadonlyMap<string, JobView>
  agentOf: (job: Job) => string | null
  now: number
}

export const insightOf = ({ jobs, views, agentOf, now }: InsightInput): Insight => {
  // By the calendar, so a week with a change of the clocks does not move the ones before it.
  const starts = Array.from({ length: WEEKS + 1 }, (_, index) => {
    const start = mondayOf(now)
    start.setDate(start.getDate() - 7 * (WEEKS - 1 - index))
    return start.getTime()
  })
  const from = starts[0] ?? now
  const finished = jobs.flatMap((job) => {
    const at = finishedAt(job, views.get(job.id))
    return at !== null && at >= from ? [{ job, at }] : []
  })
  const shown = finished.map(({ job }) => job)
  return {
    total: statsOf(shown),
    weeks: starts.slice(0, WEEKS).map((start, index) => ({
      start,
      count: finished.filter(({ at }) => at >= start && at < (starts[index + 1] ?? Infinity)).length
    })),
    byRecipe: grouped(shown, ({ recipe }) => recipe),
    byAgent: grouped(shown, agentOf)
  }
}
