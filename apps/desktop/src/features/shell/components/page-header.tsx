import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export const PageHeader = ({ className, children }: { className?: string; children: ReactNode }) => (
  <header className={cn('flex min-h-14 shrink-0 items-center gap-3 border-b border-line px-7 py-3', className)}>
    {children}
  </header>
)
