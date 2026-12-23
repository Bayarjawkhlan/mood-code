import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useHasPendingRequest } from '@/features/threads/store'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { PREVIEW_REFRESH_MS } from '../constants'
import { formatWhen, runStatusLabel } from '../labels'
import { nextTimesOf } from '../next-times'
import { useSchedules } from '../store'
import { scheduleSentence } from '../summary'
import type { ScheduleDraft } from '../types'
import { useAgentName } from '../utils'
import { RunStatusIcon } from './run-status-icon'

type EditorSideProps = {
  draft: ScheduleDraft
  scheduleId: string | null
  testRunId: string | null
  problem: string | null
  onOpenRun: (scheduleId: string, runId: string) => void
}

export const EditorSide = ({ draft, scheduleId, testRunId, problem, onOpenRun }: EditorSideProps) => {
  const { t } = useLingui()
  const schedules = useSchedules((state) => state.schedules)
  const agent = useAgentName(draft.choice.instanceId)
  const now = useNow(PREVIEW_REFRESH_MS)
  useDateFormat()

  const [times, setTimes] = useState<Array<number>>([])

  const run = schedules.find((schedule) => schedule.id === scheduleId)?.history.find(({ id }) => id === testRunId)
  const needsYou = useHasPendingRequest(run?.threadId ?? '')

  const key = JSON.stringify(draft.triggers)
  useEffect(() => {
    let cancelled = false
    void nextTimesOf(JSON.parse(key) as ScheduleDraft['triggers']).then((next) => {
      if (!cancelled) setTimes(next)
    })
    return () => {
      cancelled = true
    }
  }, [key, now])

  const sentence = scheduleSentence({ ...draft, id: scheduleId ?? '' }, agent, schedules)
  return (
    <aside
      aria-label={t`Summary`}
      className='flex w-72 shrink-0 flex-col gap-6 overflow-y-auto border-l border-line px-5 py-7'
    >
      <div className='flex flex-col gap-2'>
        <h2 className='label'>
          <Trans>In one sentence</Trans>
        </h2>
        <p className='text-[14px] leading-relaxed text-foreground'>{sentence}</p>
        {problem ? <p className='text-[12.5px] text-warn'>{problem}</p> : null}
      </div>
      {times.length > 0 ? (
        <div className='flex flex-col gap-2'>
          <h2 className='label'>
            <Trans>Next runs</Trans>
          </h2>
          <ul className='flex flex-col gap-1 font-mono text-[12px] text-fg2'>
            {times.map((time) => (
              <li key={time}>{formatWhen(time, now)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className='flex flex-col gap-2'>
        <h2 className='label'>
          <Trans>Test run</Trans>
        </h2>
        {run && scheduleId !== null ? (
          <>
            <span className='flex items-center gap-2 text-[13px]'>
              <RunStatusIcon run={run} needsYou={needsYou} />
              {runStatusLabel(run, needsYou)}
            </span>
            {run.result || run.reason ? (
              <p className='line-clamp-6 text-[12.5px] whitespace-pre-line text-fg2'>{run.result ?? run.reason}</p>
            ) : null}
            <Button
              type='button'
              size='sm'
              variant='outline'
              className='w-fit'
              onClick={() => onOpenRun(scheduleId, run.id)}
            >
              <Trans>Open the run</Trans>
            </Button>
          </>
        ) : (
          <p className='text-[12.5px] text-muted-foreground'>
            <Trans>
              Runs what is on this page now, without saving your changes. It is a real run and it costs usage.
            </Trans>
          </p>
        )}
      </div>
    </aside>
  )
}
