import { useTranslate } from '@/lib/i18n'
import type { PrState } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { GitMergeIcon, GitPullRequestClosedIcon, GitPullRequestDraftIcon, GitPullRequestIcon } from 'lucide-react'
import { PR_STATE_COLORS, PR_STATE_LABELS } from '../constants'

type PrStateIconProps = { state: PrState | null; className?: string; isDecorative?: boolean }

export const PrStateIcon = ({ state, className, isDecorative = false }: PrStateIconProps) => {
  const translate = useTranslate()
  const label = state ? translate(PR_STATE_LABELS[state]) : undefined
  const props = isDecorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label }
  const classes = cn(state ? PR_STATE_COLORS[state] : 'text-muted-foreground', className)
  switch (state) {
    case 'draft':
      return <GitPullRequestDraftIcon {...props} className={classes} />
    case 'merged':
      return <GitMergeIcon {...props} className={classes} />
    case 'closed':
      return <GitPullRequestClosedIcon {...props} className={classes} />
    case 'open':
    case null:
      return <GitPullRequestIcon {...props} className={classes} />
  }
}

export const PrStateBadge = ({ state, className }: { state: PrState; className?: string }) => {
  const translate = useTranslate()
  return (
    <span
      className={cn(
        'inline-flex h-[18px] shrink-0 items-center gap-1 rounded-sm border border-current/40 px-1.5 text-[11px] leading-none',
        PR_STATE_COLORS[state],
        className
      )}
    >
      <PrStateIcon state={state} isDecorative className='size-3' />
      {translate(PR_STATE_LABELS[state])}
    </span>
  )
}
