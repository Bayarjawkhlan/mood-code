import type { ReactNode } from 'react'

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
    className={`flex flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0a0a0a] text-left font-sans text-[13px] leading-normal text-white shadow-[0_40px_120px_-40px_rgb(0_0_0/0.9)] ${className ?? ''}`}
  >
    <div className='flex h-10 shrink-0 items-center gap-3 border-b border-white/10 bg-black px-4'>
      <span className='flex gap-1.5' aria-hidden='true'>
        <span className='size-3 rounded-full bg-[#ff5f57]' />
        <span className='size-3 rounded-full bg-[#febc2e]' />
        <span className='size-3 rounded-full bg-[#28c840]' />
      </span>
      {title ? <span className='truncate text-xs text-muted-foreground'>{title}</span> : null}
    </div>
    <div className='min-h-0 flex-1'>{children}</div>
  </div>
)

export const StatusDot = ({ tone, pulse = false }: { tone: 'lime' | 'orange' | 'blue' | 'grey'; pulse?: boolean }) => {
  const color = { lime: 'bg-lime', orange: 'bg-orange', blue: 'bg-blue', grey: 'bg-white/30' }[tone]
  return (
    <span className='relative flex size-2 shrink-0' aria-hidden='true'>
      {pulse ? (
        <span
          className={`absolute inset-0 rounded-full opacity-60 motion-safe:animate-ping motion-safe:[animation-iteration-count:3] ${color}`}
        />
      ) : null}
      <span className={`relative size-2 rounded-full ${color}`} />
    </span>
  )
}
