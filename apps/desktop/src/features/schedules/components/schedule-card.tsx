import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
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
import { EllipsisIcon, PauseIcon, PencilIcon, PlayIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react'
import { useSchedules } from '../store'
import type { Schedule } from '../types'
import { isEnvironmentMissing, runNow, scheduleStatusLabel, setScheduleEnabled } from '../utils'
import { DeleteScheduleDialog } from './delete-schedule-dialog'
import { ScheduleDialog } from './schedule-dialog'

type ScheduleCardProps = { schedule: Schedule; isOpen: boolean }

export const ScheduleCard = ({ schedule, isOpen }: ScheduleCardProps) => {
  const { t } = useLingui()
  const openSchedule = useSchedules((state) => state.openSchedule)
  const isEnvironmentGone = useEnvironments((state) => isEnvironmentMissing(schedule, state.environments))
  useDateFormat()

  const [isEditing, setIsEditing] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const { name } = schedule
  const status = scheduleStatusLabel(schedule)
  return (
    <li
      className={cn(
        'group/card relative flex flex-col gap-1 rounded-lg border bg-card p-2.5 hover:bg-accent/40 has-data-[state=open]:bg-accent/40',
        isOpen && 'border-ring/60 bg-accent/60 hover:bg-accent/60'
      )}
    >
      <button
        type='button'
        aria-current={isOpen ? 'true' : undefined}
        aria-label={schedule.unread ? t`${name}, ${status}, new run` : t`${name}, ${status}`}
        onClick={() => openSchedule(schedule.id)}
        className='absolute inset-0 rounded-lg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
      />
      <div className='pointer-events-none flex items-center gap-1.5'>
        {schedule.unread ? (
          <span role='img' aria-label={t`New run`} className='size-1.5 shrink-0 rounded-full bg-[#61afef]' />
        ) : null}
        <span className={cn('min-w-0 flex-1 truncate text-[13px]', schedule.unread && 'font-medium')}>
          {schedule.name}
        </span>
        {isEnvironmentGone ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <TriangleAlertIcon
                role='img'
                aria-label={t`Its environment was removed`}
                className='pointer-events-auto relative size-3.5 shrink-0 text-amber-500'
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
            <DropdownMenuItem onSelect={() => void runNow(schedule.id)}>
              <PlayIcon />
              <Trans>Run now</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setScheduleEnabled(schedule.id, !schedule.enabled)}>
              {schedule.enabled ? <PauseIcon /> : <PlayIcon />}
              {schedule.enabled ? <Trans>Pause</Trans> : <Trans>Resume</Trans>}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setIsEditing(true)}>
              <PencilIcon />
              <Trans>Edit</Trans>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant='destructive' onSelect={() => setIsDeleting(true)}>
              <Trash2Icon />
              <Trans>Delete…</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <p className='pointer-events-none line-clamp-2 text-xs text-muted-foreground'>{schedule.description}</p>
      <span
        className={cn(
          'pointer-events-none text-[11px]',
          schedule.enabled ? 'text-foreground' : 'text-muted-foreground'
        )}
      >
        {status}
      </span>
      {isEditing ? <ScheduleDialog schedule={schedule} onClose={() => setIsEditing(false)} /> : null}
      <DeleteScheduleDialog schedule={schedule} open={isDeleting} onOpenChange={setIsDeleting} />
    </li>
  )
}
