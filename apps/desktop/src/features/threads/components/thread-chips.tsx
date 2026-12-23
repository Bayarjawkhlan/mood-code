import { useLingui } from '@lingui/react/macro'
import { ChecksStatus } from '@/features/pull-requests/components/checks-status'
import { PrStateIcon } from '@/features/pull-requests/components/pr-state-icon'
import { PR_STATE_COLORS } from '@/features/pull-requests/constants'
import type { ChecksCount } from '@/features/pull-requests/types'
import { openPullRequests } from '@/features/pull-requests/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { LinkedPullRequest } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { GitBranchIcon } from 'lucide-react'

const CHIP =
  'flex h-6 min-w-0 items-center gap-1.5 rounded-[3px] border border-line px-1.5 font-mono text-[11.5px] text-fg2 [&>svg]:size-3 [&>svg]:shrink-0'

type BranchChipProps = { branch: string; isWorktree: boolean; isPending: boolean; base: string | null }

export const BranchChip = ({ branch, isWorktree, isPending, base }: BranchChipProps) => {
  const { t } = useLingui()

  const label = isPending
    ? t`New worktree from ${base}, made on the first send`
    : isWorktree
      ? t`Worktree on ${branch}`
      : t`Branch ${branch}`
  return (
    <IconTooltip label={label}>
      <span aria-label={label} className={cn(CHIP, 'max-w-56 min-w-6.5')}>
        <GitBranchIcon aria-hidden />
        <span className='truncate'>{branch}</span>
      </span>
    </IconTooltip>
  )
}

type PullRequestChipProps = {
  pullRequest: Pick<LinkedPullRequest, 'repo' | 'number' | 'title' | 'state'>
  checks: ChecksCount | null
}

export const PullRequestChip = ({ pullRequest, checks }: PullRequestChipProps) => {
  const { t } = useLingui()

  const { number, title } = pullRequest
  const label = title ? t`Pull request #${number}: ${title}` : t`Pull request #${number}`
  return (
    <IconTooltip label={label}>
      <button
        type='button'
        aria-label={label}
        onClick={() => openPullRequests({ repo: pullRequest.repo, number })}
        className={cn(
          CHIP,
          'shrink-0 border-transparent tabular-nums focus-ring hover:border-line hover:bg-raise',
          pullRequest.state ? PR_STATE_COLORS[pullRequest.state] : null
        )}
      >
        <PrStateIcon state={pullRequest.state} isDecorative />#{number}
        {checks ? <ChecksStatus checks={checks} isCompact /> : null}
      </button>
    </IconTooltip>
  )
}
