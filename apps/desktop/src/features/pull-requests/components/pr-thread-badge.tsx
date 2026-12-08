import { useLingui } from '@lingui/react/macro'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { LinkedPullRequest } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { PR_STATE_COLORS } from '../constants'
import { openPullRequests } from '../utils'
import { PrStateIcon } from './pr-state-icon'

type PrThreadBadgeProps = { pullRequest: LinkedPullRequest; className?: string }

export const PrThreadBadge = ({ pullRequest, className }: PrThreadBadgeProps) => {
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
          'pointer-events-auto relative flex shrink-0 items-center gap-0.5 rounded tabular-nums focus-ring hover:underline',
          pullRequest.state ? PR_STATE_COLORS[pullRequest.state] : 'text-muted-foreground',
          className
        )}
      >
        <PrStateIcon state={pullRequest.state} isDecorative className='size-3.5' />#{number}
      </button>
    </IconTooltip>
  )
}
