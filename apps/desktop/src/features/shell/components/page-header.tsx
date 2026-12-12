import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export const PageHeader = ({ className, children }: { className?: string; children: ReactNode }) => (
  <header className={cn('flex h-11 shrink-0 items-center gap-2 border-b px-4', className)}>{children}</header>
)
