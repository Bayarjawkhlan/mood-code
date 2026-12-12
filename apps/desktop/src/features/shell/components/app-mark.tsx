import { cn } from '@/lib/utils'

export const AppMark = ({ className }: { className?: string }) => (
  <svg viewBox='222 287 580 465' aria-hidden className={cn('h-3 w-auto shrink-0', className)}>
    <path
      d='M262 712 V452 A125 125 0 0 1 512 452 V712 M512 452 A125 125 0 0 1 762 452 V712'
      fill='none'
      strokeWidth={80}
      strokeLinejoin='round'
      className='stroke-foreground'
    />
    <circle cx='762' cy='712' r='40' className='fill-(--code-function)' />
  </svg>
)
