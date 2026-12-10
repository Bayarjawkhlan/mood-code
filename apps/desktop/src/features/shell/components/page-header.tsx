import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { useHasTrafficLights } from '../utils'

export const PageHeader = ({ className, children }: { className?: string; children: ReactNode }) => {
  const hasTrafficLights = useHasTrafficLights()

  return (
    <header
      data-tauri-drag-region='deep'
      className={cn('flex h-11 shrink-0 items-center gap-2 border-b px-4', hasTrafficLights && 'pl-8', className)}
    >
      {children}
    </header>
  )
}
