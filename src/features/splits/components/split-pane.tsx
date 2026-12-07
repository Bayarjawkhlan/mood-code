import { SchedulePane } from '@/features/schedules/components/schedule-pane'
import { SessionChat } from '@/features/sessions/components/session-chat'
import { SubSessionView } from '@/features/sessions/components/sub-session-view'
import { cn } from '@/lib/utils'

import type { Split } from '../types'
import { focusSplit } from '../utils'

type SplitPaneProps = { split: Split; index: number; isFocused: boolean; showFocus: boolean }

export const SplitPane = ({ split, index, isFocused, showFocus }: SplitPaneProps) => {
  const handlePointerDown = () => focusSplit(index)

  // The composer focuses itself on load; only focus moving in from elsewhere may replace the picked project.
  const handleFocus = () => {
    if (!isFocused) focusSplit(index)
  }

  return (
    <section
      aria-label="Session split"
      data-shortcut-context="session"
      data-focused={isFocused || undefined}
      data-split-index={index}
      onPointerDownCapture={handlePointerDown}
      onFocusCapture={handleFocus}
      className={cn('flex h-full min-w-0 flex-col', isFocused && showFocus && 'ring-1 ring-ring ring-inset')}
    >
      <div className="min-h-0 flex-1">
        {split.page ? (
          <SchedulePane page={split.page} />
        ) : split.subId === null ? (
          <SessionChat key={split.sessionId} sessionId={split.sessionId} autoFocus={isFocused} />
        ) : (
          <SubSessionView
            key={`${split.sessionId}/${split.subId}`}
            sessionId={split.sessionId}
            subSessionId={split.subId}
          />
        )}
      </div>
    </section>
  )
}
