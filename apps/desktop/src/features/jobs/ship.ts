import { useGit } from '@/features/git/store'
import { pushOnly, setPrMention, startCommit } from '@/features/git/utils'
import { useWorkspace } from '@/features/workspace/store'
import { findJob, findThread, projectOf } from './now'
import { useJobs } from './store'
import type { Job } from './types'

// The Git menu's own actions, pointed at the folder the job works in. Only a click of the user gets here.

export type ShipAction = 'commit' | 'push' | 'createPr'

const jobFolder = (job: Pick<Job, 'threadId' | 'projectId' | 'work'>): string | null => {
  const worktree = findThread(job.threadId)?.worktree
  if (job.work !== null) return worktree?.path ?? null
  return projectOf(job)?.path ?? null
}

export const shipJob = async (jobId: string, action: ShipAction) => {
  const job = findJob(jobId)
  const root = job ? jobFolder(job) : null
  if (!job || root === null) return
  // The Git menu's dialogs belong to the folder that is open.
  useWorkspace.getState().setActiveProjectKey(job.work === null ? job.projectId : root)
  await useGit.getState().refresh(root)
  await useGit.getState().loadOverview(root)
  if (action === 'push') await pushOnly(root)
  else startCommit(root, action)
}

const mentionOf = (root: string) => {
  const { jobs } = useJobs.getState()
  const job = jobs.find((candidate) => candidate.work !== null && jobFolder(candidate) === root)
  return job ? prMentionOf(job) : null
}

// It only names the issue: "Fixes" would let GitHub or Linear close it when the pull request is merged.
export const prMentionOf = ({ title, source }: Pick<Job, 'title' | 'source'>) => {
  switch (source?.kind) {
    case 'issue':
      return { title, line: `For ${source.url}` }
    case 'task':
      return { title, line: `For ${source.key}: ${source.url}` }
    default:
      return null
  }
}

export const watchPrMentions = () => {
  setPrMention(mentionOf)
  return () => setPrMention(() => null)
}
