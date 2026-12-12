import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ThreadChat } from '@/features/threads/components/thread-chat'
import { useHasPendingRequest } from '@/features/threads/store'
import { useThreadField } from '@/features/threads/utils'
import { setThreadUnread } from '@/features/workspace/utils'
import { formatDateTime, useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { XIcon } from 'lucide-react'
import { useSchedules } from '../store'
import type { ScheduleRun } from '../types'
import { runStatusLabel } from '../utils'
import { RunStatusIcon } from './schedule-history'

type RunCardProps = { run: ScheduleRun; onClose: () => void }

export const RunCard = ({ run, onClose }: RunCardProps) => {
  const { t } = useLingui()
  const threadId = run.threadId ?? ''
  const setShownRunThread = useSchedules((state) => state.setShownRunThread)
  const isUnread = useThreadField(threadId, 'unread') === true
  const needsYou = useHasPendingRequest(threadId)
  useDateFormat()

  useEffect(() => {
    setShownRunThread(threadId)
    return () => setShownRunThread(null)
  }, [threadId, setShownRunThread])

  useEffect(() => {
    if (isUnread) setThreadUnread(threadId, false)
  }, [isUnread, threadId])

  const when = formatDateTime(run.startedAt)
  return (
    <section aria-label={t`Automation run from ${when}`} className='flex h-full min-w-0 flex-col'>
      <header
        className={cn(
          'flex min-h-14 shrink-0 items-center gap-2.5 border-b border-line pr-3 pl-5',
          needsYou && run.status === 'running' && 'bg-warn/8'
        )}
      >
        <RunStatusIcon run={run} needsYou={needsYou} />
        <h2 className='min-w-0 truncate text-[14px] font-medium text-foreground'>{runStatusLabel(run, needsYou)}</h2>
        <span className='min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground'>{when}</span>
        <IconTooltip label={t`Close the run`}>
          <button type='button' aria-label={t`Close the run`} onClick={onClose} className='icon-action'>
            <XIcon />
          </button>
        </IconTooltip>
      </header>
      <div className='min-h-0 flex-1'>
        {run.threadId === null ? (
          <p className='p-4 text-[13px] text-muted-foreground'>
            <Trans>This run did not start a thread.</Trans>
          </p>
        ) : (
          <ThreadChat key={run.threadId} threadId={run.threadId} autoFocus={false} layout='card' />
        )}
      </div>
    </section>
  )
}
