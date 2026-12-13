import { cn } from '@/lib/utils'

const LEVELS = 4

export const AccessNotches = ({ level, className }: { level: number; className?: string }) => (
  <span aria-hidden className={cn('flex h-2.5 shrink-0 items-stretch gap-px', className)}>
    {Array.from({ length: LEVELS }, (_, index) => (
      <span key={index} className={cn('w-[3px] bg-current', index > level && 'opacity-25')} />
    ))}
  </span>
)
