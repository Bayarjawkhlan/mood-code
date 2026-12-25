import { Trans } from '@lingui/react/macro'
import { cn } from '@/lib/utils'

type ShowMoreButtonProps = { hidden: number; onClick: () => void; className?: string }

export const ShowMoreButton = ({ hidden, onClick, className }: ShowMoreButtonProps) => (
  <button
    type='button'
    onClick={onClick}
    className={cn(
      'h-8 shrink-0 rounded-[3px] pl-8 text-left text-[12px] text-muted-foreground focus-ring hover:bg-raise/60 hover:text-foreground',
      className
    )}
  >
    <Trans>Show {hidden} more</Trans>
  </button>
)
