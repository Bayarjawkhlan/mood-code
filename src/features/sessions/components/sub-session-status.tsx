import { Spinner } from '@/components/ui/spinner'
import type { SubSessionStatus } from '@/features/workspace/types'
import { cn } from '@/lib/utils'

const LABELS: Record<SubSessionStatus, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped'
}

type SubSessionStatusBadgeProps = { status: SubSessionStatus; className?: string }

export const SubSessionStatusBadge = ({ status, className }: SubSessionStatusBadgeProps) => (
  <span
    className={cn(
      'inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground',
      status === 'failed' && 'text-destructive',
      className
    )}
  >
    {status === 'running' ? <Spinner className="size-3" /> : null}
    {LABELS[status]}
  </span>
)
