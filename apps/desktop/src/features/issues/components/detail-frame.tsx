import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { XIcon } from 'lucide-react'

type DetailFrameProps = {
  label: string
  isLoading: boolean
  problem: string | null
  actions: ReactNode
  onClose: () => void
  children: ReactNode
}

export const DetailFrame = ({ label, isLoading, problem, actions, onClose, children }: DetailFrameProps) => {
  const { t } = useLingui()
  return (
    <section aria-label={label} className='flex min-h-0 w-[45%] min-w-80 flex-col border-l'>
      <div className='flex shrink-0 items-center gap-2 border-b px-4 py-2'>
        {actions}
        <IconTooltip label={t`Close issue`}>
          <Button size='icon-sm' variant='ghost' aria-label={t`Close issue`} className='ml-auto' onClick={onClose}>
            <XIcon />
          </Button>
        </IconTooltip>
      </div>
      <ScrollArea className='min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!'>
        {isLoading ? (
          <div className='flex flex-col gap-3 p-4'>
            <Skeleton className='h-6 w-3/4' />
            <Skeleton className='h-4 w-1/3' />
            <Skeleton className='h-24 w-full' />
          </div>
        ) : problem === null ? (
          children
        ) : (
          <p className='p-4 text-sm text-destructive select-text'>{problem}</p>
        )}
      </ScrollArea>
    </section>
  )
}
