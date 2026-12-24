import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/features/shortcuts/components/icon-button'
import { useWorkspace } from '@/features/workspace/store'
import { cn } from '@/lib/utils'
import { XIcon } from 'lucide-react'
import { awayReport } from '../away'
import type { AwayReport } from '../away'
import { useJobDialogs } from '../dialogs'
import { awayLines, reasonLabel, whenLabel } from '../labels'
import { useJobs } from '../store'
import type { Job } from '../types'

const SHOWN = 4

const plainLine = (text: string) => (text.split('\n')[0] ?? '').replaceAll('`', '')

export const AwaySummary = ({ now }: { now: number }) => {
  const from = useJobs((state) => state.awayFrom)
  return from === null ? null : <Summary from={from} now={now} />
}

const Summary = ({ from, now }: { from: number; now: number }) => {
  const { t } = useLingui()
  const jobs = useJobs((state) => state.jobs)
  const views = useJobs((state) => state.views)
  const nights = useJobs((state) => state.nights)
  const endAway = useJobs((state) => state.endAway)
  const threads = useWorkspace((state) => state.threads)

  const report = awayReport({ from, now, jobs, views, nights, threads })
  const { ready, needsYou, landed, added, next } = report
  const [readyLine, needsYouLine, costLine] = awayLines(report)
  const when = whenLabel(from, now)
  return (
    <section
      aria-label={t`While you were away`}
      className='flex max-h-[45%] shrink-0 flex-col gap-3 overflow-y-auto border-b border-line px-5 py-3.5 text-[13px] text-fg2'
    >
      <div className='flex flex-wrap items-start gap-x-6 gap-y-3'>
        <div className='flex min-w-64 flex-1 flex-col gap-1'>
          <h2 className='font-mono text-[11.5px] text-muted-foreground'>
            <Trans>While you were away · {when}</Trans>
          </h2>
          <p className={cn('text-[14px]', ready.length > 0 && 'text-foreground')}>{readyLine}</p>
          <p className={cn('text-[14px]', needsYou.length > 0 && 'text-warn')}>{needsYouLine}</p>
          <p className='text-[14px]'>{costLine}</p>
        </div>
        <div className='flex shrink-0 items-center gap-1.5'>
          <NextStep next={next} />
          <IconButton label={t`Close the summary`} onClick={() => endAway(Date.now())}>
            <XIcon />
          </IconButton>
        </div>
      </div>
      {needsYou.length > 0 ? (
        <Part title={<Trans>Needs you</Trans>}>
          {needsYou.slice(0, SHOWN).map(({ job, reason }) => (
            <Line key={job.id} job={job} note={reasonLabel(reason, now)} />
          ))}
          <More count={needsYou.length - SHOWN} />
        </Part>
      ) : null}
      {ready.length > 0 ? (
        <Part title={<Trans>Ready to look at</Trans>}>
          {ready.slice(0, SHOWN).map((job) => (
            <Line key={job.id} job={job} note={plainLine(job.handIn?.summary ?? '')} />
          ))}
          <More count={ready.length - SHOWN} />
        </Part>
      ) : null}
      {landed.length > 0 ? (
        <Part title={<Trans>Merged</Trans>}>
          {landed.slice(0, SHOWN).map((job) => (
            <Line key={job.id} job={job} note={job.landed?.target ?? ''} />
          ))}
          <More count={landed.length - SHOWN} />
        </Part>
      ) : null}
      {added > 0 ? (
        <p className='text-muted-foreground'>
          <Plural
            value={added}
            one='An agent added # job to Pending. It starts when you queue it.'
            other='Agents added # jobs to Pending. They start when you queue them.'
          />
        </p>
      ) : null}
    </section>
  )
}

const NextStep = ({ next }: Pick<AwayReport, 'next'>) => {
  const openJob = useJobs((state) => state.openJob)
  const setLandAsk = useJobDialogs((state) => state.setLandAsk)

  if (next === null) return null
  if (next.kind === 'night') {
    const { night } = next
    return (
      <Button size='sm' onClick={() => setLandAsk({ kind: 'night', night })}>
        <Trans>Next: merge {night.branch}…</Trans>
      </Button>
    )
  }
  const { job, why } = next
  return (
    <Button size='sm' className='max-w-72' onClick={() => openJob(job.id)}>
      <span className='truncate'>
        {why === 'ready' ? <Trans>Next: review “{job.title}”</Trans> : <Trans>Next: help “{job.title}”</Trans>}
      </span>
    </Button>
  )
}

const Part = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
  <div className='flex flex-col gap-0.5'>
    <h3 className='text-[12px] text-muted-foreground'>{title}</h3>
    <ul className='flex flex-col'>{children}</ul>
  </div>
)

const More = ({ count }: { count: number }) =>
  count > 0 ? (
    <li className='py-0.5 text-muted-foreground'>
      <Plural value={count} one='and # more' other='and # more' />
    </li>
  ) : null

const Line = ({ job, note }: { job: Job; note: string }) => {
  const openJob = useJobs((state) => state.openJob)
  return (
    <li>
      <button
        type='button'
        onClick={() => openJob(job.id)}
        className='flex w-full min-w-0 items-baseline gap-3 rounded-[2px] py-0.5 text-left focus-ring hover:text-foreground'
      >
        <span className='max-w-[45%] shrink-0 truncate text-foreground'>{job.title}</span>
        <span className='min-w-0 flex-1 truncate text-muted-foreground' title={note}>
          {note}
        </span>
      </button>
    </li>
  )
}
