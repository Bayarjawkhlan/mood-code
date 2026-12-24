import { Trans } from '@lingui/react/macro'
import { memo, useState } from 'react'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { BoardColumn } from '../board'
import { COLUMN_LABELS, FINISHED_PAGE_SIZE } from '../constants'
import { cardLabel, groupLabel } from '../labels'
import { useJobs } from '../store'
import type { Job, JobView } from '../types'
import { usePick } from '../use-pick'
import { AddFromButton } from './add-from-button'
import { HeldBack } from './held-back'
import { JobContextMenu, JobMenuButton, JobNotes, JobProject, JobState } from './job-card'
import { JobFactsLine } from './job-facts'
import { JobKindMark } from './kind-flip'
import { QuickAdd } from './quick-add'
import { StartBar } from './start-bar'
import { ThreadCards } from './thread-cards'

type JobListProps = { columns: ReadonlyArray<BoardColumn>; now: number }

export const JobList = ({ columns, now }: JobListProps) => {
  const translate = useTranslate()
  const openJobId = useJobs((state) => state.openJobId)

  return (
    <div className='@container min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-10'>
      <div className='flex flex-col gap-2'>
        <QuickAdd onLeave={() => undefined} />
        <div className='flex flex-wrap items-center gap-1.5'>
          <AddFromButton />
          <StartBar pending={columns.find(({ column }) => column === 'pending')} />
        </div>
      </div>
      {columns.map(({ column, count, groups }) => (
        <section
          key={column}
          data-board-column={column}
          tabIndex={-1}
          aria-label={translate(COLUMN_LABELS[column])}
          className='pt-5 focus-ring'
        >
          <h2 className='flex items-center gap-2 pb-1'>
            <span className='label text-fg2'>{translate(COLUMN_LABELS[column])}</span>
            <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>{count}</span>
            <span aria-hidden className='h-px flex-1 bg-line' />
          </h2>
          {groups.map((group) => (
            <ListGroup key={group.key} group={group} now={now} openJobId={openJobId} />
          ))}
          <ThreadCards column={column} />
        </section>
      ))}
    </div>
  )
}

type ListGroupProps = { group: BoardColumn['groups'][number]; now: number; openJobId: string | null }

const ListGroup = ({ group: boardGroup, now, openJobId }: ListGroupProps) => {
  const [limit, setLimit] = useState(FINISHED_PAGE_SIZE)
  const { group, wave, jobs } = boardGroup
  const isPaged = group === 'finished' && jobs.length > limit
  return (
    <div>
      {group === null ? null : (
        <h3 className={cn('flex gap-3 pt-2 pb-1 text-[12px] text-fg2', group === 'needsYou' && 'text-warn')}>
          {groupLabel(group, wave ?? 0)}
          <HeldBack group={boardGroup} />
        </h3>
      )}
      <ul>
        {(isPaged ? jobs.slice(0, limit) : jobs).map(({ job, view }) => (
          <JobRow key={job.id} job={job} view={view} now={now} isOpen={job.id === openJobId} />
        ))}
      </ul>
      {isPaged ? (
        <button
          type='button'
          onClick={() => setLimit(limit + FINISHED_PAGE_SIZE)}
          className='pt-1.5 text-[12px] text-muted-foreground underline focus-ring hover:text-foreground'
        >
          <Trans>Show more</Trans>
        </button>
      ) : null}
    </div>
  )
}

type JobRowProps = { job: Job; view: JobView; now: number; isOpen: boolean }

const JobRow = memo(({ job, view, now, isOpen }: JobRowProps) => {
  const translate = useTranslate()
  const { isPicked, handleOpen } = usePick(job, view)

  return (
    <JobContextMenu job={job} view={view}>
      <li
        data-job-card={job.id}
        className={cn(
          'group/card relative flex items-center gap-2 border-b border-line px-1 py-1.5 [contain-intrinsic-size:auto_33px] [content-visibility:auto] hover:bg-raise has-data-[state=open]:bg-raise',
          isOpen && 'bg-raise',
          isPicked && 'bg-raise shadow-[inset_2px_0_0_var(--foreground)]'
        )}
      >
        <button
          type='button'
          data-job-button
          aria-label={cardLabel(job, view, translate(COLUMN_LABELS[view.column]), now)}
          aria-pressed={isPicked || undefined}
          onClick={handleOpen}
          className='absolute inset-0 focus-ring'
        />
        <span className='pointer-events-none flex min-w-0 flex-1 items-center gap-2'>
          <JobProject job={job} />
          <span className='min-w-0 truncate text-[13px] text-foreground' title={job.title}>
            {job.title}
          </span>
          <span className='ml-auto max-w-[50%] shrink-0 [&>div]:flex-nowrap [&>div>span]:line-clamp-1'>
            <JobState isInRow job={job} view={view} now={now} />
          </span>
        </span>
        <span className='max-w-40 shrink-0 overflow-hidden @4xl:max-w-none'>
          <JobNotes isInRow job={job} view={view} />
        </span>
        <JobKindMark job={job} className='font-mono text-[11px] text-muted-foreground' />
        <JobFactsLine job={job} view={view} className='pointer-events-none shrink-0 justify-end' />
        <JobMenuButton job={job} view={view} isTabStop />
      </li>
    </JobContextMenu>
  )
})
JobRow.displayName = 'JobRow'
