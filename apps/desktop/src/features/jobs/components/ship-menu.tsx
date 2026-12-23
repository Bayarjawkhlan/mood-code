import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useGit } from '@/features/git/store'
import { openPullRequests, useBranchPullRequest } from '@/features/pull-requests/utils'
import { useWorkspace } from '@/features/workspace/store'
import { ChevronDownIcon, GitCommitHorizontalIcon, GitMergeIcon, GitPullRequestIcon, UploadIcon } from 'lucide-react'
import { shipJob } from '../ship'
import type { Job } from '../types'
import { MENU_PARTS } from './menu-parts'
import type { MenuKind } from './menu-parts'

// What leaves the Mac, and only by a click here.
export const ShipMenu = ({ job }: { job: Job }) => {
  const isBusy = useGit((state) => state.busy !== null)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size='sm' variant='outline' disabled={isBusy}>
          {isBusy ? <Trans>Working…</Trans> : <Trans>Git</Trans>}
          <ChevronDownIcon data-icon='inline-end' />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='start' className='min-w-56'>
        <ShipItems job={job} menu='dropdown' />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export const ShipItems = ({ job, menu }: { job: Job; menu: MenuKind }) => {
  const root = useWorkspace((state) => state.projects.find((project) => project.id === job.projectId)?.path ?? null)
  const worktree = useWorkspace((state) => state.threads.find((thread) => thread.id === job.threadId)?.worktree)
  const isBusy = useGit((state) => state.busy !== null)
  const pullRequest = useBranchPullRequest(root, job.work?.branch ?? null)

  const { Item } = MENU_PARTS[menu]
  const { id: jobId, work, change } = job
  const canShip = !isBusy && (work === null || worktree?.path != null)
  // Mood Code commits what a job left in its own worktree.
  const isCommitted = work !== null && change !== null && change.notCommitted === null
  const isOpen = pullRequest?.state === 'open' || pullRequest?.state === 'draft'
  const number = pullRequest?.number ?? 0
  return (
    <>
      <Item disabled={!canShip || isCommitted} onSelect={() => void shipJob(jobId, 'commit')}>
        <GitCommitHorizontalIcon />
        {isCommitted ? <Trans>Everything is committed</Trans> : <Trans>Commit…</Trans>}
      </Item>
      <Item disabled={!canShip} onSelect={() => void shipJob(jobId, 'push')}>
        <UploadIcon />
        <Trans>Push the branch</Trans>
      </Item>
      {isOpen && pullRequest ? (
        <Item onSelect={() => openPullRequests({ repo: pullRequest.repo, number })}>
          <GitMergeIcon />
          <Trans>Merge pull request #{number}…</Trans>
        </Item>
      ) : (
        <Item disabled={!canShip} onSelect={() => void shipJob(jobId, 'createPr')}>
          <GitPullRequestIcon />
          <Trans>Push and open a pull request</Trans>
        </Item>
      )}
    </>
  )
}
