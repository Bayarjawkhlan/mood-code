import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { SourceTag } from './source-tag'

export type Dot = 'ok' | 'warn' | 'bad' | 'off'

type ChannelRowProps = {
  tag: string
  title: string
  dot: Dot
  isMuted?: boolean
  action?: ReactNode
  children: ReactNode
}

export const ChannelRow = ({ tag, title, dot, isMuted = false, action, children }: ChannelRowProps) => (
  <div className={cn('flex items-start gap-3 border-b border-line py-3.5', isMuted && 'opacity-60')}>
    <SourceTag tag={tag} className='mt-0.5' />
    <div className='flex min-w-0 flex-1 flex-col gap-1'>
      <h3 className='flex items-center gap-2 text-[13.5px] font-medium'>
        {title}
        <span
          aria-hidden
          className={cn(
            'size-1.5 rounded-full',
            dot === 'ok' && 'bg-ok',
            dot === 'warn' && 'bg-warn',
            dot === 'bad' && 'bg-bad',
            dot === 'off' && 'bg-line2'
          )}
        />
      </h3>
      <div className='flex flex-col gap-1 text-[12.5px] text-muted-foreground'>{children}</div>
    </div>
    {action}
  </div>
)
