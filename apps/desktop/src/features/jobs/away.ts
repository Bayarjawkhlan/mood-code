import type { Thread } from '@/features/workspace/types'
import { blockersOf, jobTree } from './engine'
import { spentIn } from './facts'
import type { SpentTotal } from './facts'
import type { Job, JobReason, JobView, Night } from './types'

export const AWAY_AFTER_MS = 60 * 60 * 1000

type Placed = { job: Job; reason: JobReason }

// What the user does first, so that most of the rest can go on.
type NextForUser = { kind: 'job'; job: Job; why: 'needsYou' | 'ready' } | { kind: 'night'; night: Night } | null

export type AwayReport = {
  ready: Array<Job>
  needsYou: Array<Placed>
  landed: Array<Job>
  // Added to Pending by agents.
  added: number
  spent: SpentTotal
  next: NextForUser
}

type AwayInput = {
  from: number
  now: number
  jobs: ReadonlyArray<Job>
  views: ReadonlyMap<string, JobView>
  nights: ReadonlyArray<Night>
  threads: ReadonlyArray<Thread>
}

// The user's own clicks are no news to them.
const OWN_EVENTS = new Set([
  'created',
  'queued',
  'unqueued',
  'reopened',
  'closed',
  'paused',
  'planApproved',
  'tookAsIs'
])

export const hasNews = (jobs: ReadonlyArray<Job>, from: number) =>
  jobs.some(
    ({ timeline, createdAt, source }) =>
      (source?.kind === 'agent' && createdAt > from) ||
      timeline.some(({ at, kind }) => at > from && !OWN_EVENTS.has(kind))
  )

const landedAt = ({ landed, phase }: Job) =>
  landed?.at ?? (phase.kind === 'finished' && phase.how === 'merged' ? phase.at : null)

const threadsOf = (job: Job, threads: ReadonlyArray<Thread>) => {
  const reviewer = threads.find((thread) => thread.id === job.review?.threadId)
  return [...jobTree(threads, job.threadId), ...(reviewer ? [reviewer] : [])]
}

export const awayReport = ({ from, now, jobs, views, nights, threads }: AwayInput): AwayReport => {
  const placed = jobs.flatMap((job) => {
    const view = views.get(job.id)
    return view?.reason ? [{ job, view, reason: view.reason }] : []
  })
  const needsYou = placed.filter(({ view }) => view.group === 'needsYou')
  const ready = placed
    .filter(({ view, reason }) => view.group === 'toReview' && reason.kind !== 'landed' && reason.kind !== 'landing')
    .map(({ job }) => job)
    .toSorted((a, b) => (a.handIn?.at ?? a.phase.at) - (b.handIn?.at ?? b.phase.at))
  const landed = jobs.filter((job) => (landedAt(job) ?? 0) > from)

  const inTheWay = new Set(
    placed
      .filter(({ reason }) => reason.kind === 'heldBack')
      .flatMap(({ job }) => blockersOf(job, jobs, views).map((blocker) => blocker.job.id))
  )
  const blocking = needsYou.find(({ job }) => inTheWay.has(job.id))
  const night = nights.find(
    ({ projectId, branch, finish }) =>
      finish === null && jobs.some((job) => job.projectId === projectId && job.landed?.target === branch)
  )
  const nextJob = blocking?.job ?? (night ? undefined : (ready[0] ?? needsYou[0]?.job))
  return {
    ready,
    needsYou: needsYou.map(({ job, reason }) => ({ job, reason })),
    landed,
    added: jobs.filter(
      ({ source, createdAt, phase }) => source?.kind === 'agent' && createdAt > from && phase.kind === 'pending'
    ).length,
    spent: spentIn(
      jobs.map((job) => ({ tree: threadsOf(job, threads), waits: job.waits })),
      { from, to: now }
    ),
    next: nextJob
      ? { kind: 'job', job: nextJob, why: views.get(nextJob.id)?.group === 'needsYou' ? 'needsYou' : 'ready' }
      : night
        ? { kind: 'night', night }
        : null
  }
}
