import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useNeedsApproval } from '@/features/threads/store'
import { useWorkspace } from '@/features/workspace/store'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import {
  CircleCheckIcon,
  CircleStopIcon,
  CircleXIcon,
  LoaderCircleIcon,
  ShieldQuestionIcon,
  SkipForwardIcon,
  SparklesIcon
} from 'lucide-react'
import { PREVIEW_REFRESH_MS } from '../constants'
import type { Schedule, ScheduleRun } from '../types'
import { formatWhen, improveFromRun, runStatusLabel } from '../utils'

type ScheduleHistoryProps = { schedule: Schedule; className?: string }

export const ScheduleHistory = ({ schedule, className }: ScheduleHistoryProps) => {
  const { t } = useLingui()
  const now = useNow(PREVIEW_REFRESH_MS)
  return (
    <section aria-label={t`History`} className={cn('flex min-h-0 flex-col', className)}>
      <h2 className='px-3 pt-3 pb-1.5 text-xs font-medium text-muted-foreground'>
        <Trans>History</Trans>
      </h2>
      {schedule.history.length === 0 ? (
        <p className='px-3 text-xs text-muted-foreground'>
          <Trans>No runs yet.</Trans>
        </p>
      ) : (
        <ol className='flex min-h-0 flex-col overflow-y-auto px-1.5 pb-2'>
          {schedule.history.map((run) => (
            <HistoryRow key={run.id} scheduleId={schedule.id} run={run} now={now} />
          ))}
        </ol>
      )}
    </section>
  )
}

type HistoryRowProps = { scheduleId: string; run: ScheduleRun; now: number }

const HistoryRow = ({ scheduleId, run, now }: HistoryRowProps) => {
  const { t } = useLingui()
  useDateFormat()
  const threadExists = useWorkspace((state) => state.threads.some((thread) => thread.id === run.threadId))
  const needsApproval = useNeedsApproval(run.threadId ?? '')

  const label = runStatusLabel(run, needsApproval)
  const detail = [run.late ? t`Ran late` : null, run.status === 'failed' ? run.reason : null]
    .filter(Boolean)
    .join(' · ')
  const content = (
    <>
      <RunStatusIcon run={run} needsApproval={needsApproval} />
      <span className='flex min-w-0 flex-1 flex-col'>
        <span className='truncate text-[13px]'>{formatWhen(run.startedAt, now)}</span>
        <span className='truncate text-[11px] text-muted-foreground'>{detail ? `${label} · ${detail}` : label}</span>
      </span>
    </>
  )
  return (
    <li className='group/run relative flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-accent/50'>
      {run.threadId && threadExists ? (
        <Link
          to='/threads/$threadId'
          params={{ threadId: run.threadId }}
          title={t`Open the run’s thread`}
          className='flex min-w-0 flex-1 items-center gap-2 rounded focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
        >
          {content}
        </Link>
      ) : (
        <span className='flex min-w-0 flex-1 items-center gap-2'>{content}</span>
      )}
      {threadExists && run.status !== 'running' && run.status !== 'skipped' ? (
        <IconTooltip label={t`Improve from this run`}>
          <button
            type='button'
            aria-label={t`Improve from this run`}
            onClick={() => void improveFromRun(scheduleId, run.id)}
            className='icon-action hidden shrink-0 group-focus-within/run:flex group-hover/run:flex'
          >
            <SparklesIcon />
          </button>
        </IconTooltip>
      ) : null}
    </li>
  )
}

type RunStatusIconProps = { run: ScheduleRun; needsApproval: boolean }

const RunStatusIcon = ({ run, needsApproval }: RunStatusIconProps) => {
  const className = 'size-3.5 shrink-0'
  if (run.status === 'running' && needsApproval) return <ShieldQuestionIcon aria-hidden className={className} />
  switch (run.status) {
    case 'running':
      return <LoaderCircleIcon aria-hidden className={cn(className, 'animate-spin text-muted-foreground')} />
    case 'done':
      return <CircleCheckIcon aria-hidden className={cn(className, 'text-git-added')} />
    case 'failed':
      return <CircleXIcon aria-hidden className={cn(className, 'text-git-deleted')} />
    case 'stopped':
      return <CircleStopIcon aria-hidden className={cn(className, 'text-muted-foreground')} />
    case 'skipped':
      return <SkipForwardIcon aria-hidden className={cn(className, 'text-muted-foreground')} />
  }
}
