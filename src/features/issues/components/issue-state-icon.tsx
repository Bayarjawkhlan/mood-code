import { CircleCheckIcon, CircleDotIcon, CircleSlashIcon } from 'lucide-react'

import type { IssueState } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { ISSUE_STATE_LABELS } from '../constants'

export const IssueStateIcon = ({ state, className }: { state: IssueState; className?: string }) => {
  const label = ISSUE_STATE_LABELS[state]
  switch (state) {
    case 'open':
      return <CircleDotIcon role="img" aria-label={label} className={cn('text-git-added', className)} />
    case 'completed':
      return <CircleCheckIcon role="img" aria-label={label} className={cn('text-violet-400', className)} />
    case 'notPlanned':
      return <CircleSlashIcon role="img" aria-label={label} className={cn('text-muted-foreground', className)} />
  }
}
