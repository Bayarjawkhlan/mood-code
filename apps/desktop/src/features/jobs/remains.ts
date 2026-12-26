import { plural, t } from '@lingui/core/macro'
import { useWorkspace } from '@/features/workspace/store'
import { threadsOn, worktreeTarget } from '@/features/worktrees/targets'
import { ipc } from '@/lib/ipc'
import type { IgnoredFiles, JobCommitLine } from '@/lib/ipc'
import { jobTree } from './engine'
import { errorText } from './now'
import type { Job } from './types'

// What a stop would leave behind, read from Git each time it is asked. `sharers` are threads outside the job that work
// in the same worktree.
export type JobRemains = {
  // Another one for every other state of the worktree's commits and files, those Git ignores left out.
  fingerprint: string
  branch: string
  uncommitted: number
  ignored: IgnoredFiles
  commits: number | null
  // Those commits by name, the newest first. Empty when nothing would be lost with the branch.
  only: Array<JobCommitLine>
  sharers: Array<string>
}

// Null when there is no worktree. With a `problem` nobody knows what is in it, so it may not be deleted.
export type Remains = JobRemains | { problem: string } | null

export const isReadable = (remains: Remains | undefined): remains is JobRemains =>
  remains != null && !('problem' in remains)

const looseProblem = (count: number) =>
  plural(count, {
    one: '# commit in it is on no branch. Delete the worktree from its thread, which names it.',
    other: '# commits in it are on no branch. Delete the worktree from its thread, which names them.'
  })

export const readRemains = async (job: Pick<Job, 'threadId' | 'projectId'>): Promise<Remains> => {
  const { projects, threads } = useWorkspace.getState()
  const worktree = threads.find((thread) => thread.id === job.threadId)?.worktree
  const target = worktree ? worktreeTarget(worktree) : null
  const root = projects.find((project) => project.id === job.projectId)?.path ?? null
  if (!worktree || target === null) return null
  const own = new Set(jobTree(threads, job.threadId).map((thread) => thread.id))
  const sharers = threadsOn(threads, target).flatMap((thread) => (own.has(thread.id) ? [] : [thread.title]))
  if (root === null) return { problem: t`Its project was removed` }
  const { base, branch } = worktree
  try {
    // Before the counts, so that nothing written in between passes for something that was shown.
    const fingerprint = await ipc.jobFingerprint(target)
    if (fingerprint === null) return null
    const { uncommitted, ignored, unmerged, loose } = await ipc.worktreeState(root, target, base, branch)
    // Throwing a job away keeps or names what is on its branch, and nothing asks about these.
    if (loose.count > 0) return { problem: looseProblem(loose.count) }
    const only = (unmerged ?? 0) > 0 ? await ipc.jobCommits(root, base, branch) : []
    return { fingerprint, branch, uncommitted, ignored, commits: unmerged, only, sharers }
  } catch (error) {
    return { problem: errorText(error) }
  }
}

// Whether throwing the work away now would take exactly what the user was shown.
export const isCoveredBy = (now: JobRemains, shown: JobRemains) =>
  now.sharers.length === 0 &&
  now.fingerprint === shown.fingerprint &&
  now.ignored.count <= shown.ignored.count &&
  (now.ignored.complete || !shown.ignored.complete)
