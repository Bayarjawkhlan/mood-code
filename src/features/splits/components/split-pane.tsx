import { SchedulePane } from '@/features/schedules/components/schedule-pane'
import { SessionChat } from '@/features/sessions/components/session-chat'
import { SubSessionView } from '@/features/sessions/components/sub-session-view'

import { useSplits } from '../store'
import type { Split } from '../types'
import { focusSplit } from '../utils'
import { SplitHeader } from './split-header'

type SplitPaneProps = { split: Split; index: number; isFocused: boolean; showFocus: boolean }

export const SplitPane = ({ split, index, isFocused, showFocus }: SplitPaneProps) => {
  const close = useSplits((state) => state.close)

  // Pressing × must not focus the split first: that would put its session in the URL just before it closes.
  const handleFocus = (event: React.SyntheticEvent) => {
    if (event.target instanceof Element && event.target.closest('[data-split-close]')) return
    focusSplit(index)
  }

  return (
    <section
      aria-label="Session split"
      data-shortcut-context="session"
      data-focused={isFocused || undefined}
      onPointerDownCapture={handleFocus}
      onFocusCapture={handleFocus}
      className="flex h-full min-w-0 flex-col"
    >
      <SplitHeader
        sessionId={split.sessionId}
        page={split.page}
        isFocused={isFocused}
        showFocus={showFocus}
        onClose={() => close(index)}
      />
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
