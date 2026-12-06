import type { ProviderInstanceState } from '@/lib/ipc'
import { cn } from '@/lib/utils'

type StatusDotProps = { state: ProviderInstanceState | undefined; className?: string }

export const StatusDot = ({ state, className }: StatusDotProps) => (
  <span
    aria-hidden
    className={cn(
      'size-1.5 shrink-0 rounded-full',
      state === 'authenticated' && 'bg-git-added',
      state === 'notSignedIn' && 'bg-git-modified',
      state === 'notInstalled' && 'bg-destructive',
      (state === 'disabled' || state === undefined) && 'bg-muted-foreground/50',
      className
    )}
  />
)
