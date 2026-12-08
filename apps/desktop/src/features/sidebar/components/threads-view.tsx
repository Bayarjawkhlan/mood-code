import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ScrollArea } from '@/components/ui/scroll-area'
import { InboxButton } from '@/features/inbox/components/inbox-button'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useCommandKeys } from '@/features/shortcuts/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { ParkedBucket, ProjectChoice } from '@/features/workspace/types'
import { findProject, pickProjectFolder } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, ClockIcon, FolderPlusIcon, SearchIcon, SquarePenIcon, XIcon } from 'lucide-react'
import { PARKED_PAGE_SIZE } from '../constants'
import { threadsByBucket, useStartDraft } from '../utils'
import { ProjectFilter } from './project-filter'
import { ParkedRow, ThreadRow } from './thread-row'

const PARKED_LABEL: Record<ParkedBucket, MessageDescriptor> = { snoozed: msg`Snoozed`, settled: msg`Settled` }

type ThreadsViewProps = { now: number }

export const ThreadsView = ({ now }: ThreadsViewProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const threads = useWorkspace((state) => state.threads)
  const projects = useWorkspace((state) => state.projects)
  const filter = useWorkspace((state) => state.projectFilter)
  const search = useWorkspace((state) => state.search)
  const setSearch = useWorkspace((state) => state.setSearch)
  const setFilter = useWorkspace((state) => state.setProjectFilter)
  const setPaletteOpen = useWorkspace((state) => state.setPaletteOpen)

  const [expanded, setExpanded] = useState<Record<ParkedBucket, boolean>>({ snoozed: false, settled: false })
  const [showAll, setShowAll] = useState<Record<ParkedBucket, boolean>>({ snoozed: false, settled: false })

  const handleToggle = (bucket: ParkedBucket) => {
    setExpanded((current) => ({ ...current, [bucket]: !current[bucket] }))
    setShowAll((current) => ({ ...current, [bucket]: false }))
  }

  const query = search.trim().toLowerCase()
  const byBucket = threadsByBucket(threads, filter, search, now)
  const parked = (['snoozed', 'settled'] as const).filter((bucket) => byBucket[bucket].length > 0)
  const filterName = filter === NO_PROJECT ? null : findProject(projects, filter)?.name
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='flex shrink-0 items-center gap-1 px-1.5 pt-1.5 pb-1'>
        <div className='relative min-w-0 flex-1'>
          <SearchIcon className='pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground' />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setSearch('')}
            placeholder={t`Search`}
            aria-label={t`Search threads`}
            className='h-7 w-full input-field pr-6 pl-7 text-[13px]'
          />
          {search ? (
            <IconTooltip label={t`Clear search`}>
              <button
                type='button'
                aria-label={t`Clear search`}
                onClick={() => setSearch('')}
                className='absolute top-1/2 right-1 icon-action -translate-y-1/2'
              >
                <XIcon />
              </button>
            </IconTooltip>
          ) : null}
        </div>
        <ProjectFilter />
        <InboxButton />
        <IconTooltip label={t`Schedules`}>
          <Link
            to='/threads/schedules'
            aria-label={t`Schedules`}
            className='flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
          >
            <ClockIcon className='size-4' />
          </Link>
        </IconTooltip>
        <IconTooltip label={t`New thread`} command='thread.new'>
          <button
            type='button'
            aria-label={t`New thread`}
            onClick={() => setPaletteOpen(true)}
            className='flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
          >
            <SquarePenIcon className='size-4' />
          </button>
        </IconTooltip>
      </div>

      <ScrollArea className='min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!'>
        <div className={cn('flex flex-col gap-1 pt-1.5 pr-2.5 pl-1.5', parked.length > 0 ? 'pb-1.5' : 'pb-2.5')}>
          {byBucket.active.map((thread) => (
            <ThreadRow key={thread.id} thread={thread} now={now} />
          ))}
          {byBucket.active.length === 0 ? (
            <ListEmpty
              hasThreads={threads.length > 0}
              query={query}
              filter={filter}
              filterName={filterName ?? null}
              onShowAll={() => setFilter(null)}
              onNewThread={() => setPaletteOpen(true)}
            />
          ) : null}
        </div>
      </ScrollArea>

      {parked.length > 0 ? (
        <div className='flex max-h-[55%] shrink-0 flex-col gap-1 overflow-y-auto px-1.5 pt-1 pb-2.5'>
          {parked.map((bucket) => {
            const rows = byBucket[bucket]
            const shown = showAll[bucket] ? rows : rows.slice(0, PARKED_PAGE_SIZE)
            const hidden = rows.length - shown.length
            return (
              <section key={bucket} aria-label={translate(PARKED_LABEL[bucket])} className='flex flex-col gap-1'>
                <button
                  type='button'
                  aria-expanded={expanded[bucket]}
                  onClick={() => handleToggle(bucket)}
                  className='flex h-8 w-full shrink-0 items-center gap-1 rounded-lg px-2.5 text-[0.8125rem] text-muted-foreground hover:text-foreground'
                >
                  <ChevronRightIcon className={cn('size-3.5 transition-transform', expanded[bucket] && 'rotate-90')} />
                  {translate(PARKED_LABEL[bucket])}
                  <span className='ml-auto tabular-nums'>{rows.length}</span>
                </button>
                {expanded[bucket]
                  ? shown.map((thread) => <ParkedRow key={thread.id} thread={thread} bucket={bucket} now={now} />)
                  : null}
                {expanded[bucket] && hidden > 0 ? (
                  <button
                    type='button'
                    onClick={() => setShowAll((current) => ({ ...current, [bucket]: true }))}
                    className='h-8 shrink-0 rounded-lg px-2.5 text-left text-[0.8125rem] text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
                  >
                    <Trans>Show {hidden} more</Trans>
                  </button>
                ) : null}
              </section>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

type ListEmptyProps = {
  hasThreads: boolean
  query: string
  filter: ProjectChoice | null
  filterName: string | null
  onShowAll: () => void
  onNewThread: () => void
}

const ListEmpty = ({ hasThreads, query, filter, filterName, onShowAll, onNewThread }: ListEmptyProps) => {
  const { t } = useLingui()
  const newThreadKeys = useCommandKeys('thread.new')

  const startDraft = useStartDraft()

  const handleAddProject = async () => {
    const project = await pickProjectFolder()
    if (project) startDraft(project.id)
  }

  if (query) {
    return (
      <p className='px-2 py-3 text-[12px] text-muted-foreground'>
        <Trans>No threads match “{query}”.</Trans>
      </p>
    )
  }
  if (filter !== null) {
    return (
      <Empty className='gap-3 p-4'>
        <EmptyHeader>
          <EmptyDescription className='text-[12px]'>
            {filterName ? t`No active threads in ${filterName}` : t`No active threads without a project`}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className='gap-1'>
          <Button size='sm' onClick={() => startDraft(filter)} className='max-w-full'>
            <span className='truncate'>
              {filterName ? t`New thread in ${filterName}` : t`New thread without a project`}
            </span>
          </Button>
          <Button variant='link' size='sm' onClick={onShowAll} className='text-muted-foreground'>
            <Trans>Show all projects</Trans>
          </Button>
        </EmptyContent>
      </Empty>
    )
  }
  return (
    <Empty className='gap-3 p-4'>
      <EmptyHeader>
        <EmptyTitle className='text-[13px]'>{hasThreads ? t`No active threads` : t`No threads yet`}</EmptyTitle>
        <EmptyDescription className='text-[12px]'>
          <Trans>Start one in a project or in a scratch folder.</Trans>
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className='flex-row flex-wrap justify-center gap-2'>
        <Button variant='secondary' size='sm' onClick={onNewThread}>
          <Trans>New thread</Trans> {newThreadKeys ? <ComboKeys combo={newThreadKeys} /> : null}
        </Button>
        <Button variant='ghost' size='sm' onClick={() => void handleAddProject()}>
          <FolderPlusIcon />
          <Trans>Add project…</Trans>
        </Button>
      </EmptyContent>
    </Empty>
  )
}
