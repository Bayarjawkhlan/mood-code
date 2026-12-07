import { SchedulePane } from '@/features/schedules/components/schedule-pane'
import { cn } from '@/lib/utils'
import { SessionChat } from '@/features/sessions/components/session-chat'
import { SubSessionView } from '@/features/sessions/components/sub-session-view'

import { useSplits } from '../store'
import type { Split } from '../types'
import { focusSplit } from '../utils'
import { SplitCloseButton, SplitHeader } from './split-header'

type SplitPaneProps = { split: Split; index: number; isFocused: boolean; showFocus: boolean }

export const SplitPane = ({ split, index, isFocused, showFocus }: SplitPaneProps) => {
  const close = useSplits((state) => state.close)

  // Pressing × must not focus the split first: that would put its session in the URL just before it closes.
  const isClose = (event: React.SyntheticEvent) =>
    event.target instanceof Element && event.target.closest('[data-split-close]') !== null

  const handlePointerDown = (event: React.PointerEvent) => {
    if (!isClose(event)) focusSplit(index)
  }

  // The composer focuses itself on load; only focus moving in from elsewhere may replace the picked project.
  const handleFocus = (event: React.FocusEvent) => {
    if (!isFocused && !isClose(event)) focusSplit(index)
  }

  return (
    <section
      aria-label="Session split"
      data-shortcut-context="session"
      data-focused={isFocused || undefined}
      onPointerDownCapture={handlePointerDown}
      onFocusCapture={handleFocus}
      className={cn(
        'flex h-full min-w-0 flex-col',
        split.page && isFocused && showFocus && 'ring-1 ring-ring ring-inset'
      )}
    >
      {split.page ? null : (
        <SplitHeader
          sessionId={split.sessionId}
          isFocused={isFocused}
          showFocus={showFocus}
          onClose={() => close(index)}
        />
      )}
      <div className="min-h-0 flex-1">
        {split.page ? (
          <SchedulePane page={split.page} trailing={<SplitCloseButton onClose={() => close(index)} />} />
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
