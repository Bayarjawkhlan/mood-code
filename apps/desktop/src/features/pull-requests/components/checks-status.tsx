import { useLingui } from '@lingui/react/macro'
import { cn } from '@/lib/utils'
import { CircleCheckIcon, CircleDotIcon, CircleXIcon } from 'lucide-react'
import type { BranchPullRequest, ChecksCount } from '../types'
import { PrStateIcon } from './pr-state-icon'

type ChecksStatusProps = { checks: ChecksCount; isCompact?: boolean; className?: string }

// A failure shows even while other checks still run: it already decides the outcome.
export const ChecksStatus = ({ checks, isCompact = false, className }: ChecksStatusProps) => {
  const { t } = useLingui()

  if (checks.total === 0) return null
  const { failed, running, total } = checks
  const status =
    failed > 0
      ? {
          Icon: CircleXIcon,
          color: 'text-git-deleted',
          text: t`${failed} failed`,
          label: t`${failed} of ${total} checks failed`
        }
      : running > 0
        ? {
            Icon: CircleDotIcon,
            color: 'text-amber-500',
            text: t`${running} running`,
            label: t`${running} of ${total} checks running`
          }
        : { Icon: CircleCheckIcon, color: 'text-git-added', text: t`Checks passed`, label: t`All checks passed` }
  return (
    <span
      role='img'
      aria-label={status.label}
      className={cn('flex shrink-0 items-center gap-1 tabular-nums', status.color, className)}
    >
      <status.Icon aria-hidden className='size-3.5' />
      {isCompact ? null : status.text}
    </span>
  )
}

export const BranchPrSummary = ({ pullRequest }: { pullRequest: BranchPullRequest }) => (
  <>
    <PrStateIcon state={pullRequest.state} />
    <span className='flex min-w-0 flex-1 flex-col'>
      <span className='truncate'>{pullRequest.title}</span>
      <span className='flex items-center gap-2 text-[11px] text-muted-foreground'>
        <span className='font-mono tabular-nums'>#{pullRequest.number}</span>
        {pullRequest.checks ? <ChecksStatus checks={pullRequest.checks} /> : null}
      </span>
    </span>
  </>
)
