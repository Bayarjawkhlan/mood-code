import { useEffect, useLayoutEffect, useMemo } from 'react'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { boardColumns } from '../board'
import { focusFirstOf, followMoved, watchPlace } from '../board-dom'
import { useCarry } from '../carry'
import { useJobs } from '../store'
import { useAway } from '../use-away'
import { AwaySummary } from './away-summary'
import { Board } from './board'
import { CheckNotice } from './check-notice'
import { InsightDialog } from './insight-dialog'
import { JobDetail } from './job-detail'
import { JobDiff } from './job-diff'
import { JobList } from './job-list'
import { JobsHeader } from './jobs-header'
import { LandBar } from './land-bar'

export const JobsPage = () => {
  const jobs = useJobs((state) => state.jobs)
  const views = useJobs((state) => state.views)
  const layout = useJobs((state) => state.layout)
  const projectId = useJobs((state) => state.projectFilter)
  const search = useJobs((state) => state.search)
  const openJob = useJobs((state) => state.jobs.find((job) => job.id === state.openJobId) ?? null)
  const now = useNow(60_000)
  useDateFormat()
  useAway()

  const columns = useMemo(() => boardColumns(jobs, views, { projectId, search }), [jobs, views, projectId, search])
  const all = useMemo(() => [...views.values()], [views])

  const wanted = useCarry((state) => state.wanted)
  useEffect(watchPlace, [])
  useLayoutEffect(followMoved, [columns])
  useEffect(() => {
    if (!wanted) return
    focusFirstOf(wanted)
    useCarry.getState().want(null)
  }, [wanted])

  const openView = openJob ? views.get(openJob.id) : undefined
  return (
    <div className='flex h-full min-w-0 flex-col bg-background'>
      <JobsHeader
        running={all.filter((view) => view.column === 'implementing').length}
        needsYou={all.filter((view) => view.group === 'needsYou').length}
      />
      <AwaySummary now={now} />
      <CheckNotice />
      <LandBar now={now} />
      <div className='relative flex min-h-0 flex-1'>
        {layout === 'board' ? (
          <Board columns={columns} now={now} isFiltered={projectId !== null || search !== ''} />
        ) : (
          <JobList columns={columns} now={now} />
        )}
        {openJob && openView ? <JobDetail job={openJob} view={openView} now={now} /> : null}
        <JobDiff />
      </div>
      <InsightDialog now={now} />
    </div>
  )
}
