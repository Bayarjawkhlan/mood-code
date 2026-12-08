import { useId } from 'react'
import { cn } from '@/lib/utils'

export const AppMark = ({ className }: { className?: string }) => {
  // The mark can render twice (title row and top bar); `url(#…)` needs a page-unique id without React's `:`/`«»`.
  const maskId = `app-mark-${useId().replace(/[^\w-]/g, '')}`

  return (
    <svg viewBox='214 320 592 384' aria-hidden className={cn('h-3 w-auto shrink-0', className)}>
      <mask id={maskId} maskUnits='userSpaceOnUse' x='214' y='320' width='592' height='384'>
        <rect x='214' y='320' width='592' height='384' fill='#fff' />
        <circle cx='609' cy='512' r='64' fill='none' stroke='#000' strokeWidth='28' />
        <circle cx='697' cy='512' r='64' fill='none' stroke='#000' strokeWidth='28' />
      </mask>
      <path
        d='M214 704 V320 H284 L360 476 L436 320 H500 V704 H432 V474 L392 556 H328 L282 474 V704 Z'
        className='fill-foreground'
      />
      <path
        d='M500 320 H614 A192 192 0 0 1 614 704 H500 Z'
        mask={`url(#${maskId})`}
        className='fill-(--code-function)'
      />
    </svg>
  )
}
