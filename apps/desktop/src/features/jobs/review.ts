import { buildReviewPrompt } from '@/features/review-notes/notes'
import type { ReviewNote } from '@/features/review-notes/types'
import { useWorkspace } from '@/features/workspace/store'
import type { Job } from './types'

export const jobReviewKey = (jobId: string) => `job:${jobId}`

export const requestWithNotes = (request: string, notes: ReadonlyArray<ReviewNote>) =>
  [request.trim(), notes.length > 0 ? buildReviewPrompt(notes, { kind: 'local' }) : '']
    .filter((part) => part !== '')
    .join('\n\n')

export type ChangeRange = { root: string; from: string; to: string }

// The two commits between which everything the job did lies, wherever its worktree and its branch are by now.
export const changeRange = (job: Pick<Job, 'projectId' | 'baseCommit' | 'change' | 'landed'>): ChangeRange | null => {
  const root = useWorkspace.getState().projects.find((project) => project.id === job.projectId)?.path
  const to = job.change?.snapshot ?? job.landed?.commit
  return root === undefined || job.baseCommit === null || to === undefined ? null : { root, from: job.baseCommit, to }
}
