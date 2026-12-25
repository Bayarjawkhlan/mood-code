import type { ReactNode } from 'react'
import { StatusRing } from '@/components/status-ring'
import type { RingState } from '@/components/status-ring'
import { cn } from '@/lib/utils'
import { ChevronRightIcon } from 'lucide-react'
import { useRail } from '../store'
import type { SectionId } from '../store'

type SectionHeaderProps = {
  id: SectionId
  label: string
  isFolded: boolean
  // A search keeps the section open.
  isLocked: boolean
  count: number
  ring: RingState | null
  children?: ReactNode
}

export const SectionHeader = ({ id, label, isFolded, isLocked, count, ring, children }: SectionHeaderProps) => {
  const toggleSection = useRail((state) => state.toggleSection)

  return (
    <div className='flex h-7 items-center gap-0.5 pr-1'>
      <button
        type='button'
        aria-expanded={!isFolded}
        disabled={isLocked}
        onClick={() => toggleSection(id)}
        className='group/section flex h-full min-w-0 flex-1 items-center gap-1 rounded-[3px] pr-1.5 pl-2 focus-ring'
      >
        <span className='truncate label group-enabled/section:group-hover/section:text-foreground'>{label}</span>
        <ChevronRightIcon
          aria-hidden
          className={cn(
            'size-3 shrink-0 text-muted-foreground transition-transform group-enabled/section:group-hover/section:text-foreground',
            !isFolded && 'rotate-90'
          )}
        />
        <span aria-hidden className='mx-0.5 h-px min-w-2 flex-1 bg-line' />
        {isFolded ? (
          <>
            {ring ? <StatusRing state={ring} /> : null}
            <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>{count}</span>
          </>
        ) : null}
      </button>
      {children}
    </div>
  )
}
