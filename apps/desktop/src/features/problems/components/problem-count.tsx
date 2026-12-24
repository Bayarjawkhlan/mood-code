import { cn } from '@/lib/utils'

const MAX_SHOWN = 999

type ProblemCountProps = { errors: number; warnings: number }

export const ProblemCount = ({ errors, warnings }: ProblemCountProps) => {
  const count = errors > 0 ? errors : warnings
  if (count === 0) return null
  return (
    <span className={cn('text-[11px] tabular-nums', errors > 0 ? 'text-destructive' : 'text-warn')}>
      {count > MAX_SHOWN ? `${MAX_SHOWN}+` : count}
    </span>
  )
}
