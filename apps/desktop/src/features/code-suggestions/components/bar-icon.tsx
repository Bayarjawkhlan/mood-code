import { StatusRing } from '@/components/status-ring'
import { cn } from '@/lib/utils'
import { HourglassIcon, PauseIcon, SparklesIcon } from 'lucide-react'
import type { BarState } from '../types'

export const BarIcon = ({ state }: { state: BarState }) => (
  <span aria-hidden className='flex items-center gap-0.5'>
    <SparklesIcon className={cn('size-3.5', state === 'off' && 'opacity-50')} />
    {state === 'off' ? <PauseIcon className='size-2.5' /> : null}
    {state === 'slow' ? <HourglassIcon className='size-2.5 text-warn' /> : null}
    {state === 'failed' ? <StatusRing state='failed' className='size-3' /> : null}
  </span>
)
