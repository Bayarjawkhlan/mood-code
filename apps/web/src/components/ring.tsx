const RING_STATES = ['working', 'needsYou', 'doneUnread', 'failed', 'subThread'] as const

export type RingState = (typeof RING_STATES)[number]

const COLORS: Record<RingState, string> = {
  working: 'text-signal',
  needsYou: 'text-warn',
  doneUnread: 'text-foreground',
  failed: 'text-bad',
  subThread: 'text-signal'
}

const ring = { cx: 8, cy: 8, r: 5.5, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 } as const

const Glyph = ({ state }: { state: RingState }) => {
  switch (state) {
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
            className='origin-center motion-safe:animate-spin'
            style={{ animationDuration: '1.4s' }}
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
    case 'subThread':
      return (
        <>
          <circle cx={5.75} cy={8} r={4} fill='none' stroke='currentColor' strokeWidth={1.4} />
          <circle cx={10.25} cy={8} r={4} fill='none' stroke='currentColor' strokeWidth={1.4} />
        </>
      )
  }
}

export const Ring = ({ state, className }: { state: RingState; className?: string }) => (
  <svg viewBox='0 0 16 16' aria-hidden='true' className={`shrink-0 ${COLORS[state]} ${className ?? ''}`}>
    <Glyph state={state} />
  </svg>
)
