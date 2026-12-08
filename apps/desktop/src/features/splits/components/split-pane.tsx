import { useLingui } from '@lingui/react/macro'
import { InboxView } from '@/features/inbox/components/inbox-view'
import { SchedulePane } from '@/features/schedules/components/schedule-pane'
import { SubThreadView } from '@/features/threads/components/sub-thread-view'
import { ThreadChat } from '@/features/threads/components/thread-chat'
import type { Split } from '../types'
import { focusSplit } from '../utils'

type SplitPaneProps = { split: Split; index: number; isFocused: boolean; isSplit: boolean }

export const SplitPane = ({ split, index, isFocused, isSplit }: SplitPaneProps) => {
  const { t } = useLingui()

  const handlePointerDown = () => focusSplit(index)

  // The composer focuses itself on load; only focus moving in from elsewhere may replace the picked project.
  const handleFocus = () => {
    if (!isFocused) focusSplit(index)
  }

  return (
    <section
      aria-label={t`Thread split`}
      data-shortcut-context='thread'
      data-focused={isFocused || undefined}
      data-drop-zone
      data-split-index={index}
      onPointerDownCapture={handlePointerDown}
      onFocusCapture={handleFocus}
      className='flex h-full min-w-0 flex-col'
    >
      <div className='min-h-0 flex-1'>
        {split.page?.kind === 'inbox' ? (
          <InboxView />
        ) : split.page ? (
          <SchedulePane page={split.page} />
        ) : split.subId === null ? (
          <ThreadChat
            key={split.threadId}
            threadId={split.threadId}
            autoFocus={isFocused}
            layout={isSplit ? 'split' : 'single'}
          />
        ) : (
          <SubThreadView
            key={`${split.threadId}/${split.subId}`}
            threadId={split.threadId}
            subThreadId={split.subId}
            isSplit={isSplit}
          />
        )}
      </div>
    </section>
  )
}
