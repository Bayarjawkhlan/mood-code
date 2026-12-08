import { Trans, useLingui } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { revealInFinder } from '@/features/files/utils'
import { BranchPicker } from '@/features/git/components/branch-picker'
import { useGit } from '@/features/git/store'
import { formatCount, pushOnly, startCommit, useGitOverview } from '@/features/git/utils'
import { openPullRequests } from '@/features/pull-requests/utils'
import { useSettings, useSettingsDialog } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { useSplits } from '@/features/splits/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ActiveLocation } from '@/features/workspace/types'
import { WorktreeDropdownItems } from '@/features/worktrees/components/worktree-menu-items'
import {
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
  UploadIcon,
  XIcon
} from 'lucide-react'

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
  const openProjectSettings = useSettingsDialog((state) => state.openProject)
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))
  const worktree = useWorkspace((state) => state.threads.find((thread) => thread.id === threadId)?.worktree)
  const isRunning = useWorkspace(
    (state) => state.threads.find((thread) => thread.id === threadId)?.turnStartedAt != null
  )

  const [isBranchOpen, setBranchOpen] = useState(false)
  const opensBranchRef = useRef(false)

  useGitOverview(root)

  const handleOpenBranches = () => {
    opensBranchRef.current = true
    setBranchOpen(true)
  }

  // Focus going back to the trigger would count as outside the branch popover and close it at once.
  const handleMenuCloseAutoFocus = (event: Event) => {
    if (!opensBranchRef.current) return
    opensBranchRef.current = false
    event.preventDefault()
  }

  const isRepo = root !== null && status?.isRepo === true
  const canCloseSplit = splitCount > 1 && splitIndex !== -1
  const base = summary?.base
  return (
    <Popover open={isBranchOpen} onOpenChange={setBranchOpen}>
      <DropdownMenu>
        <IconTooltip label={t`Thread actions`}>
          <PopoverAnchor asChild>
            <DropdownMenuTrigger asChild>
              <Button variant='ghost' size='icon-xs' aria-label={t`Thread actions`} className='text-muted-foreground'>
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
          </PopoverAnchor>
        </IconTooltip>
        <DropdownMenuContent align='end' className='w-64' onCloseAutoFocus={handleMenuCloseAutoFocus}>
          {location ? (
            <DropdownMenuGroup>
              <DropdownMenuLabel className='flex min-w-0 items-center gap-2 pr-1'>
                <ProjectAvatar project={location.project} size='sm' />
                <span className='min-w-0 flex-1 truncate' title={location.root}>
                  {location.name}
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
              {location.project ? (
                <DropdownMenuItem onSelect={() => openProjectSettings(location.key)}>
                  <Settings2Icon />
                  <Trans>Project settings…</Trans>
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
          ) : null}
          {onFork ? (
            <DropdownMenuItem onSelect={onFork}>
              <GitForkIcon />
              <Trans>Fork thread</Trans>
            </DropdownMenuItem>
          ) : null}
          {isRepo ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem disabled={isBusy} onSelect={handleOpenBranches}>
                  <GitBranchIcon />
                  <span className='min-w-0 flex-1 truncate'>{status.branch ?? t`Detached HEAD`}</span>
                </DropdownMenuItem>
                <DropdownMenuItem disabled={isBusy} onSelect={() => startCommit(root, 'commitPush')}>
                  <CloudUploadIcon />
                  <Trans>Commit & push</Trans>
                </DropdownMenuItem>
                <DropdownMenuItem disabled={isBusy} onSelect={() => startCommit(root, 'commit')}>
                  <GitCommitHorizontalIcon />
                  <Trans>Commit</Trans>
                </DropdownMenuItem>
                <DropdownMenuItem disabled={isBusy} onSelect={() => void pushOnly(root)}>
                  <UploadIcon />
                  <Trans>Push</Trans>
                </DropdownMenuItem>
                {isGithubOn ? (
                  <DropdownMenuItem onSelect={() => openPullRequests()}>
                    <GitPullRequestIcon />
                    <Trans>Pull requests</Trans>
                  </DropdownMenuItem>
                ) : null}
                {summary ? (
                  <DropdownMenuLabel className='flex items-center gap-2 font-normal text-muted-foreground'>
                    <FileDiffIcon className='size-4' />
                    <span className='min-w-0 flex-1 truncate'>
                      {base ? t`Changes vs ${base}` : t`Uncommitted changes`}
                    </span>
                    <span className='flex shrink-0 gap-1.5 font-mono text-xs tabular-nums'>
                      <span className='text-diff-added'>+{formatCount(summary.added)}</span>
                      <span className='text-diff-deleted'>−{formatCount(summary.removed)}</span>
                    </span>
                  </DropdownMenuLabel>
                ) : null}
              </DropdownMenuGroup>
            </>
          ) : null}
          {worktree ? <WorktreeDropdownItems threadId={threadId} worktree={worktree} isRunning={isRunning} /> : null}
          {canCloseSplit ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => closeSplit(splitIndex)}>
                <XIcon />
                <Trans>Close split</Trans>
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {root !== null ? (
        <PopoverContent align='end' className='w-72 gap-0 p-1'>
          <BranchPicker root={root} onDone={() => setBranchOpen(false)} />
        </PopoverContent>
      ) : null}
    </Popover>
  )
}
