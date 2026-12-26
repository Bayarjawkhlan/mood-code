import type { Thread } from '@/features/workspace/types'
import type { Job, JobReason, JobView } from './types'

// What the owner hears about: a job that newly needs them or is ready to look at. A question or an approval is told by
// its thread already, and a job this run of the app has not seen before is not news.
export const noticeFor = (before: JobView | undefined, after: JobView | undefined): JobReason | null => {
  if (!before || !after?.reason || before === after) return null
  const { reason } = after
  if (reason.kind === 'question' || reason.kind === 'approval' || reason.kind === 'confirm') return null
  if (after.group === 'needsYou') return before.reason?.kind === reason.kind ? null : reason
  if (reason.kind === 'landStopped') return before.reason?.kind === reason.kind ? null : reason
  return reason.kind === 'handedIn' && before.column !== 'done' ? reason : null
}

// A job that needs the user is in the inbox with its thread; these have none that could stand for them.
export const jobsWithoutThread = (
  jobs: ReadonlyArray<Job>,
  views: ReadonlyMap<string, JobView>,
  threads: ReadonlyArray<Pick<Thread, 'id'>>
) => {
  const known = new Set(threads.map((thread) => thread.id))
  return jobs.flatMap((job) => {
    const { group, reason = null } = views.get(job.id) ?? {}
    const hasThread = job.threadId !== null && known.has(job.threadId)
    return group === 'needsYou' && reason && !hasThread ? [{ job, reason }] : []
  })
}

// How the inbox treats the main thread of a job that is not in Done; the thread's own rules do for the others.
export const jobThreadStates = (jobs: ReadonlyArray<Job>, views: ReadonlyMap<string, JobView>) => {
  const states = new Map<string, 'needsYou' | 'quiet'>()
  for (const { id, threadId } of jobs) {
    const view = views.get(id)
    if (threadId === null || !view || view.column === 'done') continue
    states.set(threadId, view.group === 'needsYou' ? 'needsYou' : 'quiet')
  }
  return states
}
