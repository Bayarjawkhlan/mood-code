import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useGit } from '@/features/git/store'
import { openPullRequests, useBranchPullRequest } from '@/features/pull-requests/utils'
import { useWorkspace } from '@/features/workspace/store'
import { ChevronDownIcon, GitCommitHorizontalIcon, GitMergeIcon, GitPullRequestIcon, UploadIcon } from 'lucide-react'
import { shipJob } from '../ship'
import type { Job } from '../types'

// What leaves the Mac, and only by a click here.
export const ShipMenu = ({ job }: { job: Job }) => {
  const root = useWorkspace((state) => state.projects.find((project) => project.id === job.projectId)?.path ?? null)
  const worktree = useWorkspace((state) => state.threads.find((thread) => thread.id === job.threadId)?.worktree)
  const isBusy = useGit((state) => state.busy !== null)
  const pullRequest = useBranchPullRequest(root, job.work?.branch ?? null)

  const { id: jobId, work } = job
  const hasFolder = work === null || worktree?.path != null
  const isOpen = pullRequest?.state === 'open' || pullRequest?.state === 'draft'
  const number = pullRequest?.number ?? 0
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size='sm' variant='outline' disabled={isBusy}>
          {isBusy ? <Trans>Working…</Trans> : <Trans>Git</Trans>}
          <ChevronDownIcon data-icon='inline-end' />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='start' className='min-w-56'>
        {work === null ? (
          <DropdownMenuItem onSelect={() => void shipJob(jobId, 'commit')}>
            <GitCommitHorizontalIcon />
            <Trans>Commit</Trans>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem disabled={!hasFolder} onSelect={() => void shipJob(jobId, 'push')}>
          <UploadIcon />
          <Trans>Push the branch</Trans>
        </DropdownMenuItem>
        {isOpen && pullRequest ? (
          <DropdownMenuItem onSelect={() => openPullRequests({ repo: pullRequest.repo, number })}>
            <GitMergeIcon />
            <Trans>Merge pull request #{number}…</Trans>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem disabled={!hasFolder} onSelect={() => void shipJob(jobId, 'createPr')}>
            <GitPullRequestIcon />
            <Trans>Push and open a pull request</Trans>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
