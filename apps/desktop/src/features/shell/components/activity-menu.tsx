import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { MouseEvent } from 'react'
import { PopoverTrigger } from '@/components/ui/popover'
import { ActivityPanel } from '@/features/activity/components/activity-panel'
import { useActivityPanel } from '@/features/activity/store'
import { useKeepAwake } from '@/features/threads/store'
import { ActivityIcon } from 'lucide-react'
import { BarButton } from './bar-button'

const GAP = 8

export const ActivityMenu = ({ side }: { side: 'top' | 'right' }) => {
  const { t } = useLingui()
  const isHeld = useKeepAwake((state) => state.isHeld)
  const isOpen = useActivityPanel((state) => state.tab !== null)

  const [sideOffset, setSideOffset] = useState(GAP)

  // The popover opens beside the rail, not over it, whichever footer button column the trigger sits in.
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    const railRight = event.currentTarget.closest('aside')?.getBoundingClientRect().right
    const buttonRight = event.currentTarget.getBoundingClientRect().right
    setSideOffset(railRight === undefined ? GAP : Math.max(GAP, railRight - buttonRight + GAP))
  }

  return (
    <ActivityPanel sideOffset={sideOffset}>
      <PopoverTrigger asChild>
        <BarButton
          label={isHeld ? t`Activity monitor · Keeping this Mac awake` : t`Activity monitor`}
          side={side}
          isActive={isOpen}
          className='relative size-8'
          onClick={handleClick}
        >
          <ActivityIcon />
          {isHeld ? <span aria-hidden className='absolute top-1.5 right-1.5 size-1.5 rounded-full bg-signal' /> : null}
        </BarButton>
      </PopoverTrigger>
    </ActivityPanel>
  )
}
