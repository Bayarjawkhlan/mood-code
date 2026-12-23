import { Trans, useLingui } from '@lingui/react/macro'
import { useNow } from '@/hooks/use-now'
import { PREVIEW_REFRESH_MS } from '../constants'
import type { Schedule } from '../types'
import { HistoryHead, HistoryRow } from './history-row'

type ScheduleHistoryProps = {
  schedule: Schedule
  openRunId: string | null
  lastRunId: string | null
  onOpen: (runId: string) => void
}

export const ScheduleHistory = ({ schedule, openRunId, lastRunId, onOpen }: ScheduleHistoryProps) => {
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
    <div className='@container flex flex-col pt-3'>
      <HistoryHead hasName={false} />
      <ol aria-label={t`History`} className='flex flex-col'>
        {schedule.history.map((run) => (
          <HistoryRow
            key={run.id}
            scheduleId={schedule.id}
            name={null}
            run={run}
            now={now}
            isOpen={run.id === openRunId}
            isLastOpened={run.id === lastRunId}
            onOpen={() => onOpen(run.id)}
          />
        ))}
      </ol>
    </div>
  )
}
