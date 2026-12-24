import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ThreadChat } from '@/features/threads/components/thread-chat'
import { useHasPendingRequest } from '@/features/threads/store'
import { useThreadField } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { setThreadUnread } from '@/features/workspace/utils'
import { formatDateTime, useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { ArrowLeftIcon, RotateCwIcon, SquareIcon, XIcon } from 'lucide-react'
import { runStatusLabel } from '../labels'
import { runAgain, stopRun } from '../runs'
import { useSchedules } from '../store'
import type { ScheduleRun } from '../types'
import { RunRecord } from './run-record'
import { RunStatusIcon } from './run-status-icon'

// Alone, it stands in place of its automation instead of beside it.
type RunCardProps = { scheduleId: string; run: ScheduleRun; isAlone: boolean; onClose: () => void }

export const RunCard = ({ scheduleId, run, isAlone, onClose }: RunCardProps) => {
  const { t } = useLingui()
  const threadId = run.threadId ?? ''
  const setShownRunThread = useSchedules((state) => state.setShownRunThread)
  const threadExists = useWorkspace((state) => state.threads.some((thread) => thread.id === run.threadId))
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
  const isGoing = run.status === 'running' || run.status === 'queued'
  return (
    <section aria-label={t`Automation run from ${when}`} className='flex h-full min-w-0 flex-col'>
      <header
        className={cn(
          'flex min-h-14 shrink-0 items-center gap-2.5 border-b border-line pr-3',
          isAlone ? 'pl-3' : 'pl-5',
          needsYou && run.status === 'running' && 'bg-warn/8'
        )}
      >
        {isAlone ? (
          <button type='button' aria-label={t`Back to the automation`} onClick={onClose} className='icon-action'>
            <ArrowLeftIcon />
          </button>
        ) : null}
        <RunStatusIcon run={run} needsYou={needsYou} />
        <h2 className='max-w-[70%] shrink-0 truncate text-[14px] font-medium text-foreground'>
          {runStatusLabel(run, needsYou)}
        </h2>
        <span className='min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground'>{when}</span>
        {isGoing ? (
          <Button size='sm' variant='ghost' onClick={() => stopRun(scheduleId, run.id)}>
            <SquareIcon data-icon='inline-start' />
            <Trans>Stop</Trans>
          </Button>
        ) : (
          <Button size='sm' variant='ghost' onClick={() => runAgain(scheduleId, run.id)}>
            <RotateCwIcon data-icon='inline-start' />
            <Trans>Run again</Trans>
          </Button>
        )}
        {isAlone ? null : (
          <IconTooltip label={t`Close the run`}>
            <button type='button' aria-label={t`Close the run`} onClick={onClose} className='icon-action'>
              <XIcon />
            </button>
          </IconTooltip>
        )}
      </header>
      <RunRecord run={run} />
      <div data-shortcut-context={threadExists ? 'thread' : undefined} className='min-h-0 flex-1'>
        {threadExists ? (
          <ThreadChat key={threadId} threadId={threadId} autoFocus={false} layout='card' />
        ) : (
          <div className='flex h-full flex-col gap-3 overflow-y-auto p-5 text-[13px]'>
            <p className='text-muted-foreground'>
              {run.threadId === null ? (
                <Trans>This run did not start a thread.</Trans>
              ) : (
                <Trans>The thread of this run was deleted.</Trans>
              )}
            </p>
            {run.result ? (
              <pre className='font-mono text-xs wrap-anywhere whitespace-pre-wrap text-fg2 select-text'>
                {run.result}
              </pre>
            ) : null}
          </div>
        )}
      </div>
    </section>
  )
}
