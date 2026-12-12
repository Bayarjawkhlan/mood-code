import { Trans } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { StatusRing } from '@/components/status-ring'
import type { SubThread } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { formatTimer } from '../tool-runs'
import { subagentElapsed, useNow } from '../utils'
import { SubThreadStatusBadge } from './sub-thread-status'

type SubThreadCardProps = { threadId: string; subThread: SubThread }

export const SubThreadCard = ({ threadId, subThread }: SubThreadCardProps) => {
  const isRunning = subThread.status === 'running'
  const now = useNow(isRunning)

  const elapsed = subagentElapsed(subThread, now)
  return (
    <Link
      to='/threads/$threadId/$subThreadId'
      params={{ threadId, subThreadId: subThread.id }}
      title={subThread.description === '' ? undefined : subThread.description}
      className='flex h-7 max-w-full min-w-0 items-center gap-2 self-start rounded border border-line px-2 text-[13px] hover:bg-raise focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
    >
      <StatusRing state='subThread' className='size-3.5' />
      <span className='shrink-0 label text-signal'>
        {subThread.kind === 'side' ? <Trans>Side question</Trans> : <Trans>Sub-thread</Trans>}
      </span>
      {subThread.kind === 'side' ? null : <span className='min-w-0 truncate'>{subThread.title}</span>}
      {elapsed === null ? null : (
        <span
          className={cn(
            'shrink-0 font-mono text-[11.5px] tabular-nums',
            isRunning ? 'text-signal' : 'text-muted-foreground'
          )}
        >
          {formatTimer(elapsed)}
        </span>
      )}
      {subThread.status === 'done' || isRunning ? null : <SubThreadStatusBadge status={subThread.status} />}
    </Link>
  )
}
