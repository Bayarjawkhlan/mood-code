import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { moveHint } from '../actions'
import { canOrder, isSamePlace } from '../board'
import type { BoardColumn, BoardGroup, DropTarget } from '../board'
import { useCarry } from '../carry'
import { COLUMN_LABELS, FINISHED_PAGE_SIZE, JOB_COLUMNS } from '../constants'
import { groupLabel } from '../labels'
import { planMove } from '../moves'
import { boardNow, findJob } from '../runner'
import { useJobs } from '../store'
import type { JobColumn } from '../types'
import { useCarryKeys } from '../use-carry-keys'
import { useCarryPointer } from '../use-carry-pointer'
import { goOnWithout } from '../utils'
import { ColumnGuide } from './column-guide'
import { JobCard, JobProject } from './job-card'
import { QuickAdd } from './quick-add'
import { ThreadCards } from './thread-cards'

type BoardProps = { columns: ReadonlyArray<BoardColumn>; now: number; isFiltered: boolean }

export const Board = ({ columns, now, isFiltered }: BoardProps) => {
  const { t } = useLingui()
  const carriedId = useCarry((state) => state.carry?.jobId ?? null)
  const tabId = useCarry((state) => state.tabId)

  const quickAddRef = useRef<HTMLTextAreaElement>(null)
  // What each column would do with the carried card, worked out once when it is picked up.
  const hints = useMemo(() => {
    const job = carriedId === null ? undefined : findJob(carriedId)
    if (!job) return null
    const context = boardNow()
    return new Map(JOB_COLUMNS.map((column) => [column, moveHint(planMove(job, column, context))]))
  }, [carriedId])
  const { ghostRef, handlePointerDown, handleClickCapture } = useCarryPointer(columns)
  const { spoken, handleKeyDown, handleFocus } = useCarryKeys({
    columns,
    hintOf: (column) => hints?.get(column) ?? null
  })

  const ids = columns.flatMap(({ groups }) => groups.flatMap(({ jobs }) => jobs.map(({ job }) => job.id)))
  const tabStop = tabId !== null && ids.includes(tabId) ? tabId : (ids[0] ?? null)

  const handleLeaveQuickAdd = () => {
    const [first] = columns[0]?.groups[0]?.jobs ?? []
    if (first) document.querySelector<HTMLElement>(`[data-job-card="${first.job.id}"] [data-job-button]`)?.focus()
    else quickAddRef.current?.blur()
  }

  return (
    <div
      data-board
      role='group'
      aria-label={t`Job board`}
      onPointerDown={handlePointerDown}
      onClickCapture={handleClickCapture}
      onKeyDownCapture={handleKeyDown}
      onFocus={handleFocus}
      className='flex min-h-0 flex-1 overflow-x-auto'
    >
      {columns.map((column) => (
        <Column key={column.column} column={column} hint={hints?.get(column.column) ?? null} isFiltered={isFiltered}>
          {column.column === 'pending' ? <QuickAdd ref={quickAddRef} onLeave={handleLeaveQuickAdd} /> : null}
          {column.groups.map((group) => (
            <Group key={group.key} column={column.column} group={group} now={now} tabStop={tabStop} />
          ))}
          <ThreadCards column={column.column} />
        </Column>
      ))}
      <Ghost ref={ghostRef} />
      <p aria-live='assertive' className='sr-only'>
        {spoken}
      </p>
    </div>
  )
}

type ColumnProps = { column: BoardColumn; hint: string | null; isFiltered: boolean; children: ReactNode }

const Column = ({ column: { column, count }, hint, isFiltered, children }: ColumnProps) => {
  const translate = useTranslate()
  const isTarget = useCarry((state) => state.carry !== null && state.carry.target?.column === column)
  const isElsewhere = useCarry((state) => state.carry !== null && state.carry.from.column !== column)

  const label = translate(COLUMN_LABELS[column])
  return (
    <section
      aria-label={label}
      data-board-column={column}
      className={cn(
        'flex min-w-43 flex-1 flex-col border-r border-line last:border-r-0',
        isTarget && isElsewhere && hint !== null && 'bg-raise'
      )}
    >
      <header className='flex h-9 shrink-0 items-center gap-2 border-b border-line px-3'>
        <h2 className='shrink-0 label text-fg2'>{label}</h2>
        {isTarget && isElsewhere && hint !== null ? (
          <span className='min-w-0 truncate text-[12px] text-foreground'>{hint}</span>
        ) : (
          <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>{count}</span>
        )}
      </header>
      <div data-board-scroll className='flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pt-2 pb-10'>
        {children}
        {count === 0 ? <ColumnGuide column={column} isFiltered={isFiltered} /> : null}
      </div>
    </section>
  )
}

type GroupProps = { column: JobColumn; group: BoardGroup; now: number; tabStop: string | null }

const Group = ({ column, group: { key, group, wave, jobs }, now, tabStop }: GroupProps) => {
  const { t } = useLingui()
  const carriedId = useCarry((state) => state.carry?.jobId ?? null)
  const openJobId = useJobs((state) => state.openJobId)

  const [limit, setLimit] = useState(FINISHED_PAGE_SIZE)
  const isPaged = group === 'finished' && jobs.length > limit
  const shown = isPaged ? jobs.slice(0, limit) : jobs
  const isOrdered = canOrder(column, group)
  // Said once for the wave: what holds one of its jobs back holds back the others too.
  const held = group === 'wave' ? jobs.find(({ view }) => view.reason?.kind === 'heldBack') : undefined
  const label = group === null ? null : wave === 0 ? t`Queued` : groupLabel(group, wave ?? 0)
  return (
    <div data-group={key} data-ordered={isOrdered ? '' : undefined} className='flex flex-col gap-1.5'>
      {label === null ? null : (
        <h3 className='flex items-baseline gap-1.5 px-0.5 text-[12px] text-fg2'>
          <span className={cn(group === 'needsYou' && 'text-warn')}>{label}</span>
          <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>{jobs.length}</span>
          {held ? (
            <button
              type='button'
              onClick={() => goOnWithout(held.job.id)}
              className='ml-auto min-w-0 truncate rounded-[2px] text-foreground underline decoration-line2 underline-offset-3 focus-ring hover:decoration-foreground'
            >
              <Trans>Go on without it</Trans>
            </button>
          ) : null}
        </h3>
      )}
      <ul className='flex flex-col gap-1.5'>
        {shown.map(({ job, view }) => (
          <DropLineItem key={job.id} at={{ column, groupKey: key, beforeId: job.id }}>
            <JobCard
              job={job}
              view={view}
              now={now}
              isTabStop={job.id === tabStop}
              isCarried={job.id === carriedId}
              isOpen={job.id === openJobId}
            />
          </DropLineItem>
        ))}
        {isOrdered ? <DropLine at={{ column, groupKey: key, beforeId: null }} /> : null}
      </ul>
      {isPaged ? (
        <button
          type='button'
          onClick={() => setLimit(limit + FINISHED_PAGE_SIZE)}
          className='self-start rounded-[2px] px-0.5 text-[12px] text-muted-foreground underline focus-ring hover:text-foreground'
        >
          <Trans>Show more</Trans>
        </button>
      ) : null}
    </div>
  )
}

const DropLineItem = ({ at, children }: { at: DropTarget; children: ReactNode }) => (
  <>
    <DropLine at={at} />
    {children}
  </>
)

// Where the card will be put. Only groups the user orders show one, and only when the card would really move.
const DropLine = ({ at }: { at: DropTarget }) => {
  const isHere = useCarry(({ carry }) => {
    if (!carry?.target || !isSamePlace(carry.target, at)) return false
    return !isSamePlace(carry.from, at) && carry.jobId !== at.beforeId && carry.from.column === at.column
  })

  return isHere ? <li aria-hidden className='-my-1 h-0.5 rounded-full bg-foreground' /> : null
}

const Ghost = ({ ref }: { ref: React.Ref<HTMLDivElement> }) => {
  const carry = useCarry((state) => (state.carry?.by === 'pointer' ? state.carry : null))
  const job = useJobs((state) => state.jobs.find((candidate) => candidate.id === carry?.jobId))

  if (!carry || !job) return null
  const { grip } = carry
  return createPortal(
    <div
      ref={ref}
      aria-hidden
      style={{ width: grip.width, transform: `translate(${grip.x - grip.dx}px, ${grip.y - grip.dy}px)` }}
      className='pointer-events-none fixed top-0 left-0 z-50 flex items-start gap-1.5 rounded-[3px] border border-line2 bg-raise px-2.5 py-2 shadow-lg'
    >
      <JobProject job={job} />
      <span className='line-clamp-3 min-w-0 flex-1 text-[13px] leading-[18px] wrap-anywhere text-foreground'>
        {job.title}
      </span>
    </div>,
    document.body
  )
}
