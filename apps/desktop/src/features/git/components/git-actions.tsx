import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BranchPrSummary } from '@/features/pull-requests/components/checks-status'
import { openPullRequests, useBranchPullRequest } from '@/features/pull-requests/utils'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { GITHUB_OFF } from '@/features/source-control/constants'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import {
  ChevronDownIcon,
  CloudUploadIcon,
  FileDiffIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitPullRequestIcon,
  UploadIcon
} from 'lucide-react'
import { useGit } from '../store'
import { formatCount, pushOnly, startCommit } from '../utils'
import { BranchPicker } from './branch-picker'

const ROW =
  'focus-ring flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-sidebar-accent disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-sidebar-accent [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground'

const SHIP_ACTIONS = new Set(['commitPush', 'push', 'createPr'])

type GitActionsProps = { root: string; projectFolder: string | null; isWorktree: boolean; className?: string }

export const GitActions = ({ root, projectFolder, isWorktree, className }: GitActionsProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const status = useGit((state) => state.status)
  const summary = useGit((state) => state.summary)
  const branches = useGit((state) => state.branches)
  const busy = useGit((state) => state.busy)
  const gh = useGit((state) => state.gh)
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))

  const [isPickerOpen, setIsPickerOpen] = useState(false)

  const branch = status?.branch ?? null
  const pullRequest = useBranchPullRequest(root, branch)
  const current = branches?.branches.find((item) => !item.isRemote && item.name === branch)
  const isShipping = busy !== null && SHIP_ACTIONS.has(busy.action)
  const ghHint = !isGithubOn
    ? translate(GITHUB_OFF)
    : gh === null || !gh.installed
      ? t`Install the GitHub CLI (brew install gh) to create pull requests`
      : gh.authenticated
        ? null
        : t`Sign in to the GitHub CLI (gh auth login) to create pull requests`
  const branchName = branch ?? t`detached HEAD`
  const base = summary?.base ?? ''
  return (
    <div className={cn('flex flex-col rounded-lg border bg-background/40 p-1', className)}>
      <Popover open={isPickerOpen} onOpenChange={setIsPickerOpen}>
        <PopoverTrigger asChild>
          <button type='button' className={ROW} disabled={busy !== null} aria-label={t`Branch: ${branchName}`}>
            {busy?.action === 'checkout' || busy?.action === 'branch' ? <Spinner /> : <GitBranchIcon />}
            <span className='min-w-0 truncate font-mono text-[12px]'>{branch ?? t`Detached HEAD`}</span>
            {isWorktree ? (
              <span className='shrink-0 text-[11px] text-muted-foreground'>
                <Trans>worktree</Trans>
              </span>
            ) : null}
            <span className='flex-1' />
            {current && (current.ahead > 0 || current.behind > 0) ? (
              <span className='shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums'>
                {current.ahead > 0 ? `↑${current.ahead}` : ''}
                {current.behind > 0 ? ` ↓${current.behind}` : ''}
              </span>
            ) : null}
            <ChevronDownIcon className='size-3.5!' />
          </button>
        </PopoverTrigger>
        <PopoverContent align='start' className='w-72 gap-0 p-1'>
          <BranchPicker
            root={root}
            projectFolder={projectFolder}
            isWorktree={isWorktree}
            onDone={() => setIsPickerOpen(false)}
          />
        </PopoverContent>
      </Popover>
      {pullRequest ? (
        <button
          type='button'
          onClick={() => openPullRequests({ repo: pullRequest.repo, number: pullRequest.number })}
          className='flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] focus-ring hover:bg-sidebar-accent [&>svg]:size-4 [&>svg]:shrink-0'
        >
          <BranchPrSummary pullRequest={pullRequest} />
        </button>
      ) : null}
      <div className='flex items-center gap-0.5'>
        <button
          type='button'
          className={cn(ROW, 'flex-1')}
          disabled={busy !== null}
          onClick={() => startCommit(root, 'commitPush')}
        >
          {isShipping ? <Spinner /> : <CloudUploadIcon />}
          <span className='truncate'>{isShipping ? (busy.step ?? t`Working…`) : t`Commit & push`}</span>
        </button>
        <DropdownMenu>
          <IconTooltip label={t`More push actions`}>
            <DropdownMenuTrigger asChild>
              <button
                type='button'
                aria-label={t`More push actions`}
                disabled={busy !== null}
                className='flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground focus-ring hover:bg-sidebar-accent hover:text-foreground disabled:opacity-50 aria-expanded:bg-sidebar-accent'
              >
                <ChevronDownIcon className='size-3.5' />
              </button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align='end' className='min-w-48'>
            <DropdownMenuItem onSelect={() => startCommit(root, 'commit')}>
              <GitCommitHorizontalIcon />
              <Trans>Commit</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void pushOnly(root)}>
              <UploadIcon />
              <Trans>Push</Trans>
            </DropdownMenuItem>
            {ghHint ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <div>
                    <DropdownMenuItem disabled>
                      <GitPullRequestIcon />
                      <Trans>Create PR</Trans>
                    </DropdownMenuItem>
                  </div>
                </TooltipTrigger>
                <TooltipContent side='left'>{ghHint}</TooltipContent>
              </Tooltip>
            ) : (
              <DropdownMenuItem onSelect={() => startCommit(root, 'createPr')}>
                <GitPullRequestIcon />
                <Trans>Create PR</Trans>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className={cn(ROW, 'hover:bg-transparent')}>
        <FileDiffIcon />
        <span className='min-w-0 flex-1 truncate'>
          {summary === null ? t`Changes` : summary.base ? t`Changes vs ${base}` : t`Uncommitted changes`}
        </span>
        {summary ? (
          <span className='flex shrink-0 gap-1.5 font-mono text-xs tabular-nums'>
            <span className='text-diff-added'>+{formatCount(summary.added)}</span>
            <span className='text-diff-deleted'>−{formatCount(summary.removed)}</span>
          </span>
        ) : (
          <Spinner className='size-3.5' />
        )}
      </div>
    </div>
  )
}
