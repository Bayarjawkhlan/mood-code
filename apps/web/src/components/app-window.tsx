import type { CSSProperties, ReactNode } from 'react'

export const AppWindow = ({
  title,
  children,
  className
}: {
  title?: ReactNode
  children: ReactNode
  className?: string
}) => (
  <div
    className={`overflow-hidden rounded-2xl border border-white/15 bg-[#0a0a0a] text-left font-sans text-[13px] leading-normal text-white shadow-[0_40px_120px_-40px_rgb(0_0_0/0.9)] ${className ?? ''}`}
  >
    <div className='flex h-10 items-center gap-3 border-b border-white/10 bg-black px-4'>
      <span className='flex gap-1.5' aria-hidden='true'>
        <span className='size-3 rounded-full bg-[#ff5f57]' />
        <span className='size-3 rounded-full bg-[#febc2e]' />
        <span className='size-3 rounded-full bg-[#28c840]' />
      </span>
      {title ? <span className='truncate text-xs text-muted-foreground'>{title}</span> : null}
    </div>
    {children}
  </div>
)

export const Pointer = ({ from }: { from?: { x: number; y: number } }) => (
  <span
    className='demo-pointer'
    style={{ '--from-x': `${from?.x ?? 160}px`, '--from-y': `${from?.y ?? 120}px` } as CSSProperties}
    aria-hidden='true'
  >
    <span className='demo-ring absolute -top-4 -left-4 size-8 rounded-full border-2 border-orange opacity-0' />
    <svg viewBox='0 0 24 24' className='relative size-6 drop-shadow-[0_2px_6px_rgb(0_0_0/0.7)]'>
      <path d='M3 2l7.5 19 2.4-7.6L20.5 11z' fill='#fff' stroke='#000' strokeWidth='1.4' strokeLinejoin='round' />
    </svg>
  </span>
)

export const StatusDot = ({ tone, pulse = false }: { tone: 'lime' | 'orange' | 'blue' | 'grey'; pulse?: boolean }) => {
  const color = { lime: 'bg-lime', orange: 'bg-orange', blue: 'bg-blue', grey: 'bg-white/30' }[tone]
  return (
    <span className='relative flex size-2 shrink-0' aria-hidden='true'>
      {pulse ? (
        <span className={`absolute inset-0 animate-ping rounded-full opacity-60 motion-reduce:hidden ${color}`} />
      ) : null}
      <span className={`relative size-2 rounded-full ${color}`} />
    </span>
  )
}
