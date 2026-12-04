import { useLayoutEffect, useRef } from 'react'

import { cn } from '@/lib/utils'

import { useTerminals } from '../store'
import { attachPane, detachPane } from '../utils'

type TerminalViewProps = {
  tabId: string
  paneId: string
  isSplit: boolean
}

export const TerminalView = ({ tabId, paneId, isSplit }: TerminalViewProps) => {
  const setActivePane = useTerminals((state) => state.setActivePane)

  const containerRef = useRef<HTMLDivElement>(null)

  // A layout effect so detach runs before React removes the DOM, while the pane can still tell it had focus.
  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    attachPane(paneId, container)
    return () => detachPane(paneId)
  }, [paneId])

  return (
    <div
      ref={containerRef}
      onFocus={() => setActivePane(tabId, paneId)}
      className={cn(
        'h-full min-h-0 min-w-0 bg-background py-1.5 pl-3 pr-1',
        isSplit && 'focus-within:ring-1 focus-within:ring-ring focus-within:ring-inset'
      )}
    />
  )
}
