import { Trans, useLingui } from '@lingui/react/macro'
import { useEnvironments } from '@/features/environments/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useHasPendingRequest } from '@/features/threads/store'
import { formatCost } from '@/features/threads/tool-runs'
import { useWorkspace } from '@/features/workspace/store'
import { formatDuration } from '@/features/workspace/utils'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { LoaderCircleIcon, RotateCwIcon, SparklesIcon, SquareIcon } from 'lucide-react'
import { formatWhen, runStatusLabel, runTriggerLabel, triesLabel } from '../labels'
import { runAgain, stopRun } from '../runs'
import { useSchedules } from '../store'
import type { ScheduleRun } from '../types'
import { improveFromRun } from '../utils'
import { RunStatusIcon } from './run-status-icon'

export const HistoryHead = ({ hasName }: { hasName: boolean }) => (
  <div aria-hidden className='flex items-center gap-3 border-b border-line px-7 pb-2'>
    <span className='w-4 shrink-0' />
    <span className='hidden w-44 shrink-0 label @[56rem]:block'>
      <Trans>Started</Trans>
    </span>
    {hasName ? (
      <span className='hidden w-44 shrink-0 label @[56rem]:block'>
        <Trans context='column'>Automation</Trans>
      </span>
    ) : null}
    <span className='flex-1 label'>
      <Trans>Result</Trans>
    </span>
    <span className='hidden w-14 shrink-0 text-right label @[56rem]:block'>
      <Trans>Took</Trans>
    </span>
    <span className='hidden w-14 shrink-0 text-right label @[56rem]:block'>
      <Trans>Cost</Trans>
    </span>
    <span className='w-14 shrink-0' />
  </div>
)

type HistoryRowProps = {
  scheduleId: string
  // Null where every row is of one automation.
  name: string | null
  run: ScheduleRun
  now: number
  isOpen: boolean
  // Where the focus returns to when the run is closed.
  isLastOpened?: boolean
  onOpen: () => void
}

export const HistoryRow = ({ scheduleId, name, run, now, isOpen, isLastOpened = false, onOpen }: HistoryRowProps) => {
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

  const isGoing = run.status === 'running' || run.status === 'queued'
  const isBad = run.status === 'failed' || run.status === 'timedOut'
  const label = runStatusLabel(run, needsYou)
  const about = [
    run.status === 'skipped' ? null : run.reason,
    run.failedTries.length > 0 ? triesLabel(run.failedTries.length + 1) : null,
    run.late ? t`Ran late` : null,
    environmentName ? t`on ${environmentName}` : null
  ].filter(Boolean)
  const trigger = [runTriggerLabel(run.trigger), run.trigger.detail].filter(Boolean).join(': ')
  const result = run.result?.split('\n')[0] ?? null
  const canImprove = threadExists && !isGoing && run.status !== 'skipped'
  const startedAt = formatWhen(run.startedAt, now)
  const action = 'icon-action hidden shrink-0 group-focus-within/run:flex group-hover/run:flex disabled:opacity-50'
  return (
    <li
      className={cn(
        'group/run relative flex min-h-12 items-center gap-3 border-b border-line px-7 hover:bg-raise',
        isOpen && 'bg-raise'
      )}
    >
      <button
        type='button'
        aria-current={isOpen ? 'true' : undefined}
        data-focus-home={isLastOpened ? '' : undefined}
        onClick={onOpen}
        className='flex min-w-0 flex-1 items-center gap-3 self-stretch py-1.5 text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
      >
        <span className='w-4 shrink-0'>
          <RunStatusIcon run={run} needsYou={needsYou} />
        </span>
        <span className='hidden w-44 shrink-0 truncate font-mono text-xs text-fg2 @[56rem]:block'>{startedAt}</span>
        {name === null ? null : (
          <span className='hidden w-44 shrink-0 truncate text-[13px] text-foreground @[56rem]:block'>{name}</span>
        )}
        <span className='flex min-w-0 flex-1 flex-col'>
          <span
            className={cn(
              'line-clamp-2 text-[13px] wrap-anywhere @[56rem]:line-clamp-1',
              isBad ? 'text-bad' : needsYou && run.status === 'running' ? 'text-warn' : 'text-foreground'
            )}
          >
            {[label, ...about].join(' · ')}
          </span>
          <span className='truncate text-[12px] text-fg2 @[56rem]:hidden'>
            {[name, startedAt].filter(Boolean).join(' · ')}
          </span>
          <span className='truncate text-[12px] text-muted-foreground'>
            {result === null || isBad ? trigger : `${trigger} · ${result}`}
          </span>
        </span>
        <span className='hidden w-14 shrink-0 text-right font-mono text-xs text-fg2 tabular-nums @[56rem]:block'>
          {run.endedAt === null || run.status === 'skipped' ? '' : formatDuration(run.endedAt - run.startedAt)}
        </span>
        <span className='hidden w-14 shrink-0 text-right font-mono text-xs text-fg2 tabular-nums @[56rem]:block'>
          {run.costUsd === null ? '' : formatCost(run.costUsd)}
        </span>
      </button>
      <span className='flex w-14 shrink-0 items-center justify-end gap-0.5'>
        {isGoing ? (
          <IconTooltip label={t`Stop the run`}>
            <button
              type='button'
              aria-label={t`Stop the run`}
              onClick={() => stopRun(scheduleId, run.id)}
              className={action}
            >
              <SquareIcon />
            </button>
          </IconTooltip>
        ) : (
          <IconTooltip label={t`Run again`}>
            <button
              type='button'
              aria-label={t`Run again`}
              onClick={() => runAgain(scheduleId, run.id)}
              className={action}
            >
              <RotateCwIcon />
            </button>
          </IconTooltip>
        )}
        {canImprove ? (
          <IconTooltip label={isImproving ? t`Improving the instructions…` : t`Improve from this run`}>
            <button
              type='button'
              aria-label={isImproving ? t`Improving the instructions…` : t`Improve from this run`}
              disabled={isAnyImproving}
              onClick={() => void improveFromRun(scheduleId, run.id)}
              className={cn(action, isImproving && 'flex')}
            >
              {isImproving ? <LoaderCircleIcon className='animate-spin' /> : <SparklesIcon />}
            </button>
          </IconTooltip>
        ) : null}
      </span>
    </li>
  )
}
