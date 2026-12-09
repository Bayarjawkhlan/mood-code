import { Trans, useLingui } from '@lingui/react/macro'
import { useEnvironments } from '@/features/environments/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useHasPendingRequest } from '@/features/threads/store'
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
import { useSchedules } from '../store'
import type { Schedule, ScheduleRun } from '../types'
import { formatWhen, improveFromRun, runStatusLabel } from '../utils'

type ScheduleHistoryProps = { schedule: Schedule; openRunId: string | null; onOpen: (runId: string) => void }

export const ScheduleHistory = ({ schedule, openRunId, onOpen }: ScheduleHistoryProps) => {
  const { t } = useLingui()
  const now = useNow(PREVIEW_REFRESH_MS)

  if (schedule.history.length === 0) {
    return (
      <p className='p-4 text-[13px] text-muted-foreground'>
        <Trans>No runs yet. Press Run now to try it.</Trans>
      </p>
    )
  }

  return (
    <ol aria-label={t`History`} className='flex flex-col gap-0.5 p-2'>
      {schedule.history.map((run) => (
        <HistoryRow
          key={run.id}
          scheduleId={schedule.id}
          run={run}
          now={now}
          isOpen={run.id === openRunId}
          onOpen={onOpen}
        />
      ))}
    </ol>
  )
}

type HistoryRowProps = {
  scheduleId: string
  run: ScheduleRun
  now: number
  isOpen: boolean
  onOpen: (runId: string) => void
}

const HistoryRow = ({ scheduleId, run, now, isOpen, onOpen }: HistoryRowProps) => {
  const { t } = useLingui()
  useDateFormat()
  const threadExists = useWorkspace((state) => state.threads.some((thread) => thread.id === run.threadId))
  const needsYou = useHasPendingRequest(run.threadId ?? '')
  const isImproving = useSchedules((state) => state.improving[scheduleId] === run.id)
  const isAnyImproving = useSchedules((state) => state.improving[scheduleId] !== undefined)
  const environmentName = useEnvironments((state) =>
    run.environmentId === null
      ? null
      : (state.environments.find((environment) => environment.id === run.environmentId)?.name ??
        t`a removed environment`)
  )

  const label = runStatusLabel(run, needsYou)
  const detail = [
    run.late ? t`Ran late` : null,
    run.status === 'failed' ? run.reason : null,
    environmentName ? t`on ${environmentName}` : null
  ]
    .filter(Boolean)
    .join(' · ')
  const canOpen = run.threadId !== null && threadExists
  const canImprove = threadExists && run.status !== 'running' && run.status !== 'skipped'
  const content = (
    <>
      <RunStatusIcon run={run} needsYou={needsYou} />
      <span className='flex min-w-0 flex-1 flex-col'>
        <span className='truncate text-[13px]'>{formatWhen(run.startedAt, now)}</span>
        <span className='truncate text-[11px] text-muted-foreground'>{detail ? `${label} · ${detail}` : label}</span>
      </span>
    </>
  )
  return (
    <li
      className={cn(
        'group/run relative flex items-center gap-2 rounded-md px-2 py-1.5',
        canOpen && 'hover:bg-accent/50',
        isOpen && 'bg-accent hover:bg-accent'
      )}
    >
      {canOpen ? (
        <button
          type='button'
          aria-current={isOpen ? 'true' : undefined}
          onClick={() => onOpen(run.id)}
          className='flex min-w-0 flex-1 items-center gap-2 rounded text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
        >
          {content}
        </button>
      ) : (
        <span className='flex min-w-0 flex-1 items-center gap-2'>{content}</span>
      )}
      {canImprove ? (
        <IconTooltip label={isImproving ? t`Improving the instructions…` : t`Improve from this run`}>
          <button
            type='button'
            aria-label={isImproving ? t`Improving the instructions…` : t`Improve from this run`}
            disabled={isAnyImproving}
            onClick={() => void improveFromRun(scheduleId, run.id)}
            className={cn(
              'icon-action shrink-0 disabled:opacity-50',
              isImproving ? 'flex' : 'hidden group-focus-within/run:flex group-hover/run:flex'
            )}
          >
            {isImproving ? <LoaderCircleIcon className='animate-spin' /> : <SparklesIcon />}
          </button>
        </IconTooltip>
      ) : null}
    </li>
  )
}

type RunStatusIconProps = { run: ScheduleRun; needsYou: boolean }

export const RunStatusIcon = ({ run, needsYou }: RunStatusIconProps) => {
  const className = 'size-3.5 shrink-0'
  if (run.status === 'running' && needsYou) {
    return <ShieldQuestionIcon aria-hidden className={cn(className, 'text-amber-500')} />
  }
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
