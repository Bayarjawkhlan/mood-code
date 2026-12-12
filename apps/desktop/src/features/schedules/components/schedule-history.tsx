import { Trans, useLingui } from '@lingui/react/macro'
import { StatusRing } from '@/components/status-ring'
import { useEnvironments } from '@/features/environments/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useHasPendingRequest } from '@/features/threads/store'
import { useWorkspace } from '@/features/workspace/store'
import { formatDuration } from '@/features/workspace/utils'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { LoaderCircleIcon, SparklesIcon } from 'lucide-react'
import { PREVIEW_REFRESH_MS } from '../constants'
import { useSchedules } from '../store'
import type { Schedule, ScheduleRun } from '../types'
import { formatWhen, improveFromRun, runRing, runStatusLabel } from '../utils'

type ScheduleHistoryProps = { schedule: Schedule; openRunId: string | null; onOpen: (runId: string) => void }

export const ScheduleHistory = ({ schedule, openRunId, onOpen }: ScheduleHistoryProps) => {
  const { t } = useLingui()
  const now = useNow(PREVIEW_REFRESH_MS)

  if (schedule.history.length === 0) {
    return (
      <p className='px-7 py-5 text-[13px] text-muted-foreground'>
        <Trans>No runs yet. Press Run now to try it.</Trans>
      </p>
    )
  }

  return (
    <div className='flex flex-col pt-3'>
      <div aria-hidden className='flex items-center gap-3 border-b border-line px-7 pb-2'>
        <span className='w-4 shrink-0' />
        <span className='w-8 shrink-0 label'>
          <Trans>Run</Trans>
        </span>
        <span className='w-40 shrink-0 label'>
          <Trans>Started</Trans>
        </span>
        <span className='w-16 shrink-0 label'>
          <Trans>Took</Trans>
        </span>
        <span className='flex-1 label'>
          <Trans>Result</Trans>
        </span>
      </div>
      <ol aria-label={t`History`} className='flex flex-col'>
        {schedule.history.map((run, index) => (
          <HistoryRow
            key={run.id}
            scheduleId={schedule.id}
            number={schedule.history.length - index}
            run={run}
            now={now}
            isOpen={run.id === openRunId}
            onOpen={onOpen}
          />
        ))}
      </ol>
    </div>
  )
}

type HistoryRowProps = {
  scheduleId: string
  number: number
  run: ScheduleRun
  now: number
  isOpen: boolean
  onOpen: (runId: string) => void
}

const HistoryRow = ({ scheduleId, number, run, now, isOpen, onOpen }: HistoryRowProps) => {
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
      <span className='w-8 shrink-0 font-mono text-[13px] font-medium text-foreground tabular-nums'>{number}</span>
      <span className='w-40 shrink-0 truncate font-mono text-xs text-fg2'>{formatWhen(run.startedAt, now)}</span>
      <span className='w-16 shrink-0 font-mono text-xs text-fg2 tabular-nums'>
        {run.endedAt === null ? '—' : formatDuration(run.endedAt - run.startedAt)}
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 truncate text-[13px]',
          run.status === 'failed' ? 'text-bad' : needsYou && run.status === 'running' ? 'text-warn' : 'text-foreground'
        )}
      >
        {detail ? `${label} · ${detail}` : label}
      </span>
    </>
  )
  return (
    <li
      className={cn(
        'group/run relative flex min-h-11 items-center gap-2 border-b border-line px-7',
        canOpen && 'hover:bg-raise',
        isOpen && 'bg-raise hover:bg-raise'
      )}
    >
      {canOpen ? (
        <button
          type='button'
          aria-current={isOpen ? 'true' : undefined}
          onClick={() => onOpen(run.id)}
          className='flex min-w-0 flex-1 items-center gap-3 self-stretch text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
        >
          {content}
        </button>
      ) : (
        <span className='flex min-w-0 flex-1 items-center gap-3'>{content}</span>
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

export const RunStatusIcon = ({ run, needsYou }: RunStatusIconProps) => <StatusRing state={runRing(run, needsYou)} />
