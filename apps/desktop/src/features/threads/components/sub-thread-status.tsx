import { Spinner } from '@/components/ui/spinner'
import type { SubThreadStatus } from '@/features/workspace/types'
import { cn } from '@/lib/utils'

import { SUB_THREAD_STATUS_LABELS } from '../constants'

type SubThreadStatusBadgeProps = { status: SubThreadStatus; className?: string }

export const SubThreadStatusBadge = ({ status, className }: SubThreadStatusBadgeProps) => (
  <span
    className={cn(
      'inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground',
      status === 'failed' && 'text-destructive',
      className
    )}
  >
    {status === 'running' ? <Spinner className="size-3" /> : null}
    {SUB_THREAD_STATUS_LABELS[status]}
  </span>
)
