import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { EllipsisIcon, PauseIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'

import type { Schedule } from '../types'
import { runNow, scheduleStatusLabel, setScheduleEnabled } from '../utils'
import { DeleteScheduleDialog } from './delete-schedule-dialog'
import { ScheduleDialog } from './schedule-dialog'

type ScheduleCardProps = { schedule: Schedule }

export const ScheduleCard = ({ schedule }: ScheduleCardProps) => {
  const { t } = useLingui()
  useDateFormat()

  const [isEditing, setIsEditing] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const { name } = schedule
  const status = scheduleStatusLabel(schedule)
  return (
    <div className="group/card relative flex min-h-28 flex-col gap-1.5 rounded-lg border bg-card p-3 hover:bg-accent/40">
      <Link
        to="/threads/schedules/$scheduleId"
        params={{ scheduleId: schedule.id }}
        aria-label={schedule.unread ? t`${name}, ${status}, new run` : t`${name}, ${status}`}
        className="absolute inset-0 rounded-lg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
      />
      <div className="pointer-events-none flex items-center gap-1.5">
        {schedule.unread ? (
          <span role="img" aria-label={t`New run`} className="size-1.5 shrink-0 rounded-full bg-[#61afef]" />
        ) : null}
        <span className={cn('min-w-0 flex-1 truncate text-[13px]', schedule.unread && 'font-medium')}>
          {schedule.name}
        </span>
        <DropdownMenu>
          <IconTooltip label={t`Schedule actions`}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t`Schedule actions`}
                className="icon-action pointer-events-auto relative"
              >
                <EllipsisIcon />
              </button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align="end" className="min-w-40">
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
            <DropdownMenuItem variant="destructive" onSelect={() => setIsDeleting(true)}>
              <Trash2Icon />
              <Trans>Delete…</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <p className="pointer-events-none line-clamp-2 text-xs text-muted-foreground">{schedule.description}</p>
      <span
        className={cn(
          'pointer-events-none mt-auto text-[11px]',
          schedule.enabled ? 'text-foreground' : 'text-muted-foreground'
        )}
      >
        {status}
      </span>
      {isEditing ? <ScheduleDialog schedule={schedule} onClose={() => setIsEditing(false)} /> : null}
      <DeleteScheduleDialog schedule={schedule} open={isDeleting} onOpenChange={setIsDeleting} />
    </div>
  )
}
