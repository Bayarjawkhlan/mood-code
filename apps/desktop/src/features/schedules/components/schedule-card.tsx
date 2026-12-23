import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { StatusRing } from '@/components/status-ring'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useEnvironments } from '@/features/environments/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import {
  CopyIcon,
  EllipsisIcon,
  FileUpIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon,
  TriangleAlertIcon
} from 'lucide-react'
import { RECENT_RUNS } from '../constants'
import { runRing, scheduleStatusLabel } from '../labels'
import { isEnvironmentMissing, runNow } from '../runs'
import { useSchedules } from '../store'
import type { Schedule } from '../types'
import { duplicateSchedule, exportSchedules, openScheduleEditor, setScheduleEnabled } from '../utils'
import { DeleteScheduleDialog } from './delete-schedule-dialog'

type ScheduleCardProps = { schedule: Schedule; isOpen: boolean }

export const ScheduleCard = ({ schedule, isOpen }: ScheduleCardProps) => {
  const { t } = useLingui()
  const schedules = useSchedules((state) => state.schedules)
  const isAllPaused = useSchedules((state) => state.isAllPaused)
  const openSchedule = useSchedules((state) => state.openSchedule)
  const isEnvironmentGone = useEnvironments((state) => isEnvironmentMissing(schedule, state.environments))
  useDateFormat()

  const [isDeleting, setIsDeleting] = useState(false)

  const { name } = schedule
  const status = scheduleStatusLabel(schedule, schedules)
  const isRunning = schedule.history.some((run) => run.status === 'running')
  const ring = isRunning
    ? 'working'
    : schedule.problem
      ? 'failed'
      : schedule.enabled && !isAllPaused
        ? 'idle'
        : 'snoozed'
  const recent = schedule.history.slice(0, RECENT_RUNS)
  const empty = RECENT_RUNS - recent.length
  return (
    <li
      className={cn(
        'group/card relative flex flex-col gap-1 border-b border-line py-3 pr-3 pl-5 hover:bg-raise has-data-[state=open]:bg-raise',
        isOpen && 'bg-raise'
      )}
    >
      <button
        type='button'
        aria-current={isOpen ? 'true' : undefined}
        data-focus-home={isOpen ? '' : undefined}
        aria-label={schedule.unread ? t`${name}, ${status}, new run` : t`${name}, ${status}`}
        onClick={() => openSchedule(schedule.id)}
        className='absolute inset-0 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset'
      />
      <div className='pointer-events-none flex items-center gap-2'>
        <StatusRing state={ring} />
        {schedule.unread ? (
          <span role='img' aria-label={t`New run`} className='size-1.5 shrink-0 rounded-full bg-signal' />
        ) : null}
        <span className={cn('min-w-0 flex-1 truncate text-[14px] text-foreground', schedule.unread && 'font-medium')}>
          {schedule.name}
        </span>
        {isEnvironmentGone ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <TriangleAlertIcon
                role='img'
                aria-label={t`Its environment was removed`}
                className='pointer-events-auto relative size-3.5 shrink-0 text-warn'
              />
            </TooltipTrigger>
            <TooltipContent>
              <Trans>Its environment was removed, so it runs on This Mac. Edit it to pick another.</Trans>
            </TooltipContent>
          </Tooltip>
        ) : null}
        <DropdownMenu>
          <IconTooltip label={t`Automation actions`}>
            <DropdownMenuTrigger asChild>
              <button
                type='button'
                aria-label={t`Automation actions`}
                className='pointer-events-auto relative icon-action'
              >
                <EllipsisIcon />
              </button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align='end' className='min-w-40'>
            <DropdownMenuItem onSelect={() => runNow(schedule.id)}>
              <PlayIcon />
              <Trans>Run now</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setScheduleEnabled(schedule.id, !schedule.enabled)}>
              {schedule.enabled ? <PauseIcon /> : <PlayIcon />}
              {schedule.enabled ? <Trans>Pause</Trans> : <Trans>Resume</Trans>}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void openScheduleEditor(schedule.id)}>
              <PencilIcon />
              <Trans>Edit</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void duplicateSchedule(schedule.id)}>
              <CopyIcon />
              <Trans>Duplicate</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportSchedules([schedule])}>
              <FileUpIcon />
              <Trans>Export…</Trans>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant='destructive' onSelect={() => setIsDeleting(true)}>
              <Trash2Icon />
              <Trans>Delete…</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {schedule.problem ? (
        <p className='pointer-events-none line-clamp-2 pl-6 text-[12.5px] wrap-anywhere text-bad'>{schedule.problem}</p>
      ) : schedule.description ? (
        <p className='pointer-events-none line-clamp-2 pl-6 text-[12.5px] wrap-anywhere text-fg2'>
          {schedule.description}
        </p>
      ) : null}
      <span className='pointer-events-none flex items-center gap-2 pl-6'>
        <span
          className={cn(
            'min-w-0 flex-1 truncate font-mono text-[10.5px] tracking-[0.08em] uppercase',
            isRunning ? 'text-signal' : 'text-muted-foreground'
          )}
        >
          {status}
        </span>
        <span aria-hidden className='flex shrink-0 items-center gap-0.5'>
          {recent.map((run) => (
            <StatusRing key={run.id} state={runRing(run, false)} className='size-3' />
          ))}
          {Array.from({ length: empty }, (_, index) => (
            <StatusRing key={index} state='read' className='size-3 opacity-60' />
          ))}
        </span>
      </span>
      <DeleteScheduleDialog schedule={schedule} open={isDeleting} onOpenChange={setIsDeleting} />
    </li>
  )
}
