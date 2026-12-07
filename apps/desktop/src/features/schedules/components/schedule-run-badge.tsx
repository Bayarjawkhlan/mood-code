import { useLingui } from '@lingui/react/macro'
import { ClockIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

import { useSchedules } from '../store'

type ScheduleRunBadgeProps = { scheduleId: string; className?: string }

export const ScheduleRunBadge = ({ scheduleId, className }: ScheduleRunBadgeProps) => {
  const { t } = useLingui()
  const name = useSchedules((state) => state.schedules.find((schedule) => schedule.id === scheduleId)?.name ?? null)

  const label = name ?? t`Deleted schedule`
  return (
    <span
      title={t`Schedule run: ${label}`}
      className={cn(
        'inline-flex max-w-32 min-w-0 shrink items-center gap-1 text-[11px] text-muted-foreground',
        className
      )}
    >
      <ClockIcon aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  )
}
