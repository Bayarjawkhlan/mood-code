import { Trans } from '@lingui/react/macro'
import { cn } from '@/lib/utils'
import type { BoardGroup } from '../board'
import { goOnWithout } from '../utils'

type HeldBackProps = { group: BoardGroup; className?: string }

// Offered once for the wave: what holds one of its jobs back holds back the others too.
export const HeldBack = ({ group, className }: HeldBackProps) => {
  const held = group.jobs.find(({ view }) => view.reason?.kind === 'heldBack')

  if (!held) return null
  return (
    <button
      type='button'
      onClick={() => goOnWithout(held.job.id)}
      className={cn(
        'shrink-0 rounded-[2px] whitespace-nowrap text-foreground underline decoration-line2 underline-offset-3 focus-ring hover:decoration-foreground',
        className
      )}
    >
      <Trans>Go on without it</Trans>
    </button>
  )
}
