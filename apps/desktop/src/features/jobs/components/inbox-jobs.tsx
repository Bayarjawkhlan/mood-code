import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { useWorkspace } from '@/features/workspace/store'
import { reasonLabel } from '../labels'
import { openJobOnBoard } from '../open'
import { jobsWithoutThread } from '../rules'
import { useJobs } from '../store'
import { JobProject } from './job-card'

export const InboxJobs = ({ now }: { now: number }) => {
  const { t } = useLingui()
  const jobs = useJobs((state) => state.jobs)
  const views = useJobs((state) => state.views)
  const threads = useWorkspace((state) => state.threads)

  const shown = useMemo(() => jobsWithoutThread(jobs, views, threads), [jobs, views, threads])
  const count = shown.length
  if (count === 0) return null
  return (
    <section aria-label={t`Jobs that need you`} className='shrink-0'>
      <h2 className='flex h-11 items-center gap-2 border-b border-line px-7'>
        <span className='label'>
          <Trans>Jobs that need you</Trans>
        </span>
        <span className='label tabular-nums'>{count}</span>
      </h2>
      <ul className='max-h-48 overflow-y-auto'>
        {shown.map(({ job, reason }) => (
          <li key={job.id} className='border-b border-line'>
            <button
              type='button'
              onClick={() => openJobOnBoard(job.id)}
              className='flex w-full items-center gap-2 px-7 py-2 text-left focus-ring hover:bg-raise'
            >
              <JobProject job={job} />
              <span className='min-w-0 truncate text-[13px] text-foreground'>{job.title}</span>
              <span className='ml-auto max-w-[55%] shrink-0 truncate text-[12.5px] text-warn'>
                {reasonLabel(reason, now)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
