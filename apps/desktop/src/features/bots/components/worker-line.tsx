import { useNavigate } from '@tanstack/react-router'
import { StatusRing } from '@/components/status-ring'
import { threadRingState } from '@/features/sidebar/utils'
import { useNeedsApproval, useNeedsInput } from '@/features/threads/store'
import type { Thread } from '@/features/workspace/types'
import { lastActivityAt } from '@/features/workspace/utils'
import { timeAgo, useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { sourceTag } from '../utils'
import { SourceTag } from './source-tag'

// Exported for the rail, which lists a bot's workers under it while its page is open.
export const WorkerLine = ({ thread, now, className }: { thread: Thread; now: number; className?: string }) => {
  const navigate = useNavigate()
  const needsApproval = useNeedsApproval(thread.id)
  const needsInput = useNeedsInput(thread.id)
  useDateFormat()

  const tag = thread.bot?.role === 'worker' ? sourceTag(thread.bot.source) : null
  return (
    <button
      type='button'
      onClick={() => void navigate({ to: '/threads/$threadId', params: { threadId: thread.id } })}
      className={cn(
        'flex h-7 min-w-0 items-center gap-2 rounded-[3px] px-2 text-left text-[13px] text-fg2 focus-ring hover:bg-raise/60 hover:text-foreground',
        className
      )}
    >
      <StatusRing state={threadRingState(thread, needsApproval || needsInput)} className='size-3 shrink-0' />
      <span className={cn('min-w-0 flex-1 truncate', thread.unread && 'font-medium text-foreground')}>
        {thread.title}
      </span>
      {tag ? <SourceTag tag={tag} /> : null}
      <span className='shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums'>
        {timeAgo(lastActivityAt(thread), now)}
      </span>
    </button>
  )
}
