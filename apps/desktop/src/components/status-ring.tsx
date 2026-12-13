import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export type RingState = 'idle' | 'working' | 'needsYou' | 'doneUnread' | 'failed' | 'snoozed' | 'subThread' | 'read'

const LABELS: Record<RingState, MessageDescriptor> = {
  idle: msg`Idle`,
  working: msg`Working`,
  needsYou: msg`Needs you`,
  doneUnread: msg`Done, unread`,
  failed: msg`Failed`,
  snoozed: msg`Snoozed`,
  subThread: msg`Sub-thread`,
  read: msg`Read`
}

const COLORS: Record<RingState, string | null> = {
  idle: null,
  working: 'text-signal',
  needsYou: 'text-warn',
  doneUnread: null,
  failed: 'text-bad',
  snoozed: 'text-muted-foreground',
  subThread: 'text-signal',
  read: 'text-muted-foreground'
}

const ring = { cx: 8, cy: 8, r: 5.5, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 } as const

const Glyph = ({ state }: { state: RingState }) => {
  switch (state) {
    case 'idle':
    case 'read':
      return <circle {...ring} />
    case 'working':
      return (
        <>
          <circle {...ring} opacity={0.3} />
          <path
            d='M8 2.5a5.5 5.5 0 0 1 5.5 5.5'
            fill='none'
            stroke='currentColor'
            strokeWidth={1.5}
            strokeLinecap='round'
            className='origin-center animate-spin motion-reduce:animate-none'
          />
        </>
      )
    case 'needsYou':
      return (
        <>
          <circle {...ring} />
          <circle cx={8} cy={8} r={2.25} fill='currentColor' />
        </>
      )
    case 'doneUnread':
      return <circle cx={8} cy={8} r={6.25} fill='currentColor' />
    case 'failed':
      return (
        <>
          <circle {...ring} />
          <path d='M4.4 11.6 11.6 4.4' stroke='currentColor' strokeWidth={1.5} />
        </>
      )
    case 'snoozed':
      return <circle {...ring} pathLength={24} strokeDasharray='1.6 1.4' />
    case 'subThread':
      return (
        <>
          <circle cx={5.75} cy={8} r={4} fill='none' stroke='currentColor' strokeWidth={1.4} />
          <circle cx={10.25} cy={8} r={4} fill='none' stroke='currentColor' strokeWidth={1.4} />
        </>
      )
  }
}

type StatusRingProps = { state: RingState; className?: string }

export const StatusRing = ({ state, className }: StatusRingProps) => {
  const translate = useTranslate()

  return (
    <svg
      role='img'
      aria-label={translate(LABELS[state])}
      viewBox='0 0 16 16'
      data-state={state}
      className={cn('size-4 shrink-0', COLORS[state], className)}
    >
      <Glyph state={state} />
    </svg>
  )
}
