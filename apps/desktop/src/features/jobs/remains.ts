import { useWorkspace } from '@/features/workspace/store'
import { threadsOn, worktreeTarget } from '@/features/worktrees/targets'
import { readWorktreeState } from '@/features/worktrees/utils'
import { ipc } from '@/lib/ipc'
import type { IgnoredFiles, JobCommitLine } from '@/lib/ipc'
import { jobTree } from './engine'
import type { Job } from './types'

// What a stop would leave behind, read from Git each time it is asked. `sharers` are threads outside the job that work
// in the same worktree.
export type JobRemains = {
  branch: string
  uncommitted: number
  ignored: IgnoredFiles
  commits: number | null
  // Those commits by name, the newest first. Empty when nothing would be lost with the branch.
  only: Array<JobCommitLine>
  sharers: Array<string>
}

export const readRemains = async (job: Pick<Job, 'threadId' | 'projectId'>): Promise<JobRemains | null> => {
  const { projects, threads } = useWorkspace.getState()
  const worktree = threads.find((thread) => thread.id === job.threadId)?.worktree
  const target = worktree ? worktreeTarget(worktree) : null
  const root = projects.find((project) => project.id === job.projectId)?.path ?? null
  if (!worktree || target === null) return null
  const own = new Set(jobTree(threads, job.threadId).map((thread) => thread.id))
  const sharers = threadsOn(threads, target).flatMap((thread) => (own.has(thread.id) ? [] : [thread.title]))
  const state = await readWorktreeState(root, target, worktree.base)
  if (!state?.exists) return null
  return {
    branch: worktree.branch,
    uncommitted: state.uncommitted,
    ignored: state.ignored,
    commits: state.unmerged,
    only: root !== null && (state.unmerged ?? 0) > 0 ? await ipc.jobCommits(root, worktree.base, worktree.branch) : [],
    sharers
  }
}

// Whether throwing the work away now would take no more than what the user was shown.
export const isCoveredBy = (now: JobRemains, shown: JobRemains) =>
  now.sharers.length === 0 &&
  now.uncommitted <= shown.uncommitted &&
  now.ignored.count <= shown.ignored.count &&
  (now.ignored.complete || !shown.ignored.complete)
