import type { CommandOf, Outcome } from '@mood-code/protocol'
import { changeRange } from '@/features/jobs/review'
import type { Job } from '@/features/jobs/types'
import { ipc } from '@/lib/ipc'
import type { SnapshotPoint } from '@/lib/ipc'
import { toChangesView } from './changes-views'
import { clipBytes } from './clip'
import { JOB_COMMITS_MAX, JOB_REPORT_MAX_BYTES, MAX_CHANGED_FILES } from './constants'
import { failure, ok } from './lookup'

// A commit names a tree too, and two trees are all that a list or a patch is made of.
const treeAt = (commit: string): SnapshotPoint => ({ type: 'tree', id: commit })

const nothingYet = () => failure('invalidState', 'This job has no change to read yet.')

const getChanges = async (job: Job): Promise<Outcome> => {
  const range = changeRange(job)
  if (!range) return nothingYet()
  const { root, from, to } = range
  const [diff, commits] = await Promise.all([
    ipc.snapshotDiff(root, job.id, treeAt(from), treeAt(to), MAX_CHANGED_FILES),
    job.work === null ? [] : ipc.jobCommits(root, from, to)
  ])
  return ok({
    type: 'getJobChanges',
    changes: toChangesView(diff, false),
    commits: commits.slice(0, JOB_COMMITS_MAX),
    commit: to
  })
}

const getPatch = async (job: Job, { commit, path }: CommandOf<'getJobChangePatch'>): Promise<Outcome> => {
  const range = changeRange(job)
  if (!range) return nothingYet()
  if (range.to !== commit) return failure('invalidState', 'The job changed since you read the list. Read it again.')
  const patch = await ipc.snapshotPatch(range.root, job.id, treeAt(range.from), treeAt(commit), path)
  return patch === null
    ? failure('notFound', `${path} is not part of this change.`)
    : ok({ type: 'getJobChangePatch', path, ...patch })
}

const getReport = async (job: Job): Promise<Outcome> => {
  if (job.report === null) return failure('notFound', 'This job has no report.')
  const { text, truncated } = clipBytes(await ipc.jobReportRead(job.id), JOB_REPORT_MAX_BYTES)
  return ok({ type: 'getJobReport', text, truncated })
}

export const handleJobReading = (
  command: CommandOf<'getJobChanges' | 'getJobChangePatch' | 'getJobReport'>,
  job: Job
): Promise<Outcome> => {
  switch (command.type) {
    case 'getJobChanges':
      return getChanges(job)
    case 'getJobChangePatch':
      return getPatch(job, command)
    case 'getJobReport':
      return getReport(job)
  }
}
