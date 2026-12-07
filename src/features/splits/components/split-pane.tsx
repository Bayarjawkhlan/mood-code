import { SchedulePane } from '@/features/schedules/components/schedule-pane'
import { SessionChat } from '@/features/sessions/components/session-chat'
import { SubSessionView } from '@/features/sessions/components/sub-session-view'

import type { Split } from '../types'
import { focusSplit } from '../utils'

type SplitPaneProps = { split: Split; index: number; isFocused: boolean; isSplit: boolean }

export const SplitPane = ({ split, index, isFocused, isSplit }: SplitPaneProps) => {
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
      data-drop-zone
      data-split-index={index}
      onPointerDownCapture={handlePointerDown}
      onFocusCapture={handleFocus}
      className="flex h-full min-w-0 flex-col"
    >
      <div className="min-h-0 flex-1">
        {split.page ? (
          <SchedulePane page={split.page} />
        ) : split.subId === null ? (
          <SessionChat
            key={split.sessionId}
            sessionId={split.sessionId}
            autoFocus={isFocused}
            layout={isSplit ? 'split' : 'single'}
          />
        ) : (
          <SubSessionView
            key={`${split.sessionId}/${split.subId}`}
            sessionId={split.sessionId}
            subSessionId={split.subId}
            isSplit={isSplit}
          />
        )}
      </div>
    </section>
  )
}
