import { Trans, useLingui } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { baseName } from '@/features/files/paths'
import { revealInFinder } from '@/features/files/utils'
import { BranchPicker } from '@/features/git/components/branch-picker'
import { useGit } from '@/features/git/store'
import { formatCount, pushOnly, startCommit, useGitOverview } from '@/features/git/utils'
import { makeJobOfThread, useThreadJobState } from '@/features/jobs/utils'
import { BranchPrSummary } from '@/features/pull-requests/components/checks-status'
import { latestPullRequest, openPullRequests, useBranchPullRequest } from '@/features/pull-requests/utils'
import { compactPath, useHomeFolder } from '@/features/right-sidebar/utils'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { useSplits } from '@/features/splits/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ActiveLocation } from '@/features/workspace/types'
import { WorktreeDropdownItems } from '@/features/worktrees/components/worktree-menu-items'
import {
  ChevronRightIcon,
  CloudUploadIcon,
  CopyIcon,
  FileDiffIcon,
  FolderOpenIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitForkIcon,
  GitPullRequestIcon,
  MoreHorizontalIcon,
  Settings2Icon,
  SquareKanbanIcon,
  UploadIcon,
  XIcon
} from 'lucide-react'
import { threadMenuEntries } from '../menu'
import type { ThreadMenuEntry } from '../menu'

type ThreadActionsMenuProps = {
  threadId: string
  location: ActiveLocation | null
  onFork?: () => void
}

export const ThreadActionsMenu = ({ threadId, location, onFork }: ThreadActionsMenuProps) => {
  const { t } = useLingui()

  const root = location?.root ?? null
  const status = useGit((state) => (root !== null && state.root === root ? state.status : null))
  const summary = useGit((state) => (root !== null && state.root === root ? state.summary : null))
  const isBusy = useGit((state) => state.busy !== null)
  const splitCount = useSplits((state) => state.splits.length)
  const splitIndex = useSplits((state) => state.splits.findIndex((split) => split.threadId === threadId))
  const closeSplit = useSplits((state) => state.close)
  const openProjectSettings = useSettingsPage((state) => state.openProject)
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))
  const worktree = useWorkspace((state) => state.threads.find((thread) => thread.id === threadId)?.worktree)
  const isRunning = useWorkspace(
    (state) => state.threads.find((thread) => thread.id === threadId)?.turnStartedAt != null
  )
  const pullRequest = useWorkspace((state) => {
    const thread = state.threads.find((candidate) => candidate.id === threadId)
    return thread ? latestPullRequest(thread) : null
  })
  const jobState = useThreadJobState(
    useWorkspace((state) => state.threads.find((candidate) => candidate.id === threadId))
  )
  const branchPullRequest = useBranchPullRequest(root, status?.branch ?? null)
  const home = useHomeFolder()

  const [isBranchOpen, setBranchOpen] = useState(false)
  const opensBranchRef = useRef(false)

  useGitOverview(root)

  const handleOpenBranches = () => {
    opensBranchRef.current = true
  }

  // The list opens once the menu has handed focus back to its trigger; opened earlier, that focus move closes it.
  const handleMenuCloseAutoFocus = () => {
    if (!opensBranchRef.current) return
    opensBranchRef.current = false
    requestAnimationFrame(() => setBranchOpen(true))
  }

  const isRepo = root !== null && status?.isRepo === true
  const base = summary?.base
  const entries = threadMenuEntries({
    hasLocation: location !== null,
    hasProject: location?.project != null,
    canFork: onFork !== undefined,
    hasJobEntry: jobState !== 'none',
    isRepo,
    isGithubOn,
    hasSummary: summary !== null,
    isWorktree: worktree !== undefined && !worktree.unused,
    canCloseSplit: splitCount > 1 && splitIndex !== -1
  })

  const renderEntry = (entry: ThreadMenuEntry, index: number) => {
    switch (entry) {
      case 'separator':
        return <DropdownMenuSeparator key={`separator-${index}`} />
      case 'location':
        return location ? (
          <DropdownMenuLabel key={entry} className='flex min-w-0 items-center gap-2 pr-1 font-normal'>
            <ProjectAvatar project={location.project} size='sm' />
            <span className='flex min-w-0 flex-1 flex-col'>
              <span className='truncate text-[13px] font-medium text-foreground'>{baseName(location.root)}</span>
              <span className='truncate font-mono text-[11px] text-muted-foreground' title={location.root}>
                {compactPath(location.root, home)}
              </span>
            </span>
            <IconTooltip label={t`Copy path`}>
              <button
                type='button'
                aria-label={t`Copy path`}
                onClick={() => void copyToClipboard(location.root, t`Path`)}
                className='icon-action size-6 focus-ring'
              >
                <CopyIcon />
              </button>
            </IconTooltip>
            <IconTooltip label={t`Reveal in Finder`}>
              <button
                type='button'
                aria-label={t`Reveal in Finder`}
                onClick={() => revealInFinder(location.root)}
                className='icon-action size-6 focus-ring'
              >
                <FolderOpenIcon />
              </button>
            </IconTooltip>
          </DropdownMenuLabel>
        ) : null
      case 'projectSettings':
        return location ? (
          <DropdownMenuItem key={entry} onSelect={() => openProjectSettings(location.project?.id ?? location.key)}>
            <Settings2Icon />
            <Trans>Project settings…</Trans>
          </DropdownMenuItem>
        ) : null
      case 'fork':
        return (
          <DropdownMenuItem key={entry} onSelect={onFork}>
            <GitForkIcon />
            <Trans>Fork thread</Trans>
          </DropdownMenuItem>
        )
      case 'job':
        return (
          <DropdownMenuItem key={entry} onSelect={() => makeJobOfThread(threadId)}>
            <SquareKanbanIcon />
            {jobState === 'is' ? <Trans>Show its job</Trans> : <Trans>Make a job</Trans>}
          </DropdownMenuItem>
        )
      case 'branch':
        return (
          <DropdownMenuItem key={entry} disabled={isBusy} onSelect={handleOpenBranches}>
            <GitBranchIcon />
            <span className='min-w-0 flex-1 truncate font-mono text-[12px]'>{status?.branch ?? t`Detached HEAD`}</span>
            <ChevronRightIcon className='text-muted-foreground' />
          </DropdownMenuItem>
        )
      case 'commitPush':
        return root === null ? null : (
          <DropdownMenuItem key={entry} disabled={isBusy} onSelect={() => startCommit(root, 'commitPush')}>
            <CloudUploadIcon />
            <Trans>Commit & push</Trans>
          </DropdownMenuItem>
        )
      case 'commit':
        return root === null ? null : (
          <DropdownMenuItem key={entry} disabled={isBusy} onSelect={() => startCommit(root, 'commit')}>
            <GitCommitHorizontalIcon />
            <Trans>Commit</Trans>
          </DropdownMenuItem>
        )
      case 'push':
        return root === null ? null : (
          <DropdownMenuItem key={entry} disabled={isBusy} onSelect={() => void pushOnly(root)}>
            <UploadIcon />
            <Trans>Push</Trans>
          </DropdownMenuItem>
        )
      case 'pullRequests':
        return branchPullRequest ? (
          <DropdownMenuItem
            key={entry}
            onSelect={() => openPullRequests({ repo: branchPullRequest.repo, number: branchPullRequest.number })}
          >
            <BranchPrSummary pullRequest={branchPullRequest} />
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            key={entry}
            onSelect={() =>
              openPullRequests(pullRequest ? { repo: pullRequest.repo, number: pullRequest.number } : null)
            }
          >
            <GitPullRequestIcon />
            <span className='min-w-0 flex-1 truncate'>
              <Trans>Pull requests</Trans>
            </span>
            {pullRequest ? (
              <span className='shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums'>
                #{pullRequest.number}
              </span>
            ) : null}
          </DropdownMenuItem>
        )
      case 'createPullRequest':
        return root === null ? null : (
          <DropdownMenuItem key={entry} disabled={isBusy} onSelect={() => startCommit(root, 'createPr')}>
            <GitPullRequestIcon />
            <Trans>Create pull request</Trans>
          </DropdownMenuItem>
        )
      case 'changes':
        return summary ? (
          <DropdownMenuLabel key={entry} className='flex items-center gap-2 font-normal text-muted-foreground'>
            <FileDiffIcon className='size-4' />
            <span className='min-w-0 flex-1 truncate'>{base ? t`Changes vs ${base}` : t`Uncommitted changes`}</span>
            <span className='flex shrink-0 gap-1.5 font-mono text-xs tabular-nums'>
              <span className='text-diff-added'>+{formatCount(summary.added)}</span>
              <span className='text-diff-deleted'>−{formatCount(summary.removed)}</span>
            </span>
          </DropdownMenuLabel>
        ) : null
      case 'worktree':
        return worktree ? (
          <WorktreeDropdownItems key={entry} threadId={threadId} worktree={worktree} isRunning={isRunning} />
        ) : null
      case 'closeSplit':
        return (
          <DropdownMenuItem key={entry} onSelect={() => closeSplit(splitIndex)}>
            <XIcon />
            <Trans>Close split</Trans>
          </DropdownMenuItem>
        )
    }
  }

  return (
    <Popover open={isBranchOpen} onOpenChange={setBranchOpen}>
      <DropdownMenu>
        <IconTooltip label={t`Thread actions`}>
          <PopoverAnchor asChild>
            <DropdownMenuTrigger asChild>
              <Button
                variant='ghost'
                size='icon-sm'
                aria-label={t`Thread actions`}
                className='size-7 text-muted-foreground hover:text-foreground aria-expanded:text-foreground'
              >
                <MoreHorizontalIcon className='size-4' />
              </Button>
            </DropdownMenuTrigger>
          </PopoverAnchor>
        </IconTooltip>
        <DropdownMenuContent align='end' className='w-72' onCloseAutoFocus={handleMenuCloseAutoFocus}>
          {entries.map(renderEntry)}
        </DropdownMenuContent>
      </DropdownMenu>
      {root !== null ? (
        <PopoverContent align='end' className='w-96 gap-0 p-1'>
          <BranchPicker
            root={root}
            projectFolder={location?.project?.path ?? null}
            isWorktree={worktree?.path != null}
            onDone={() => setBranchOpen(false)}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  )
}
