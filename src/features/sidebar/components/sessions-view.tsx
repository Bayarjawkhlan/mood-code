import { Link } from '@tanstack/react-router'
import { ChevronRightIcon, ClockIcon, FolderPlusIcon, SearchIcon, SquarePenIcon, XIcon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ScrollArea } from '@/components/ui/scroll-area'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useCommandKeys } from '@/features/shortcuts/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { ParkedBucket, ProjectChoice } from '@/features/workspace/types'
import { findProject, pickProjectFolder } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { PARKED_PAGE_SIZE } from '../constants'
import { sessionsByBucket, useStartDraft } from '../utils'
import { ProjectFilter } from './project-filter'
import { ParkedRow, SessionRow } from './session-row'

const PARKED_LABEL: Record<ParkedBucket, string> = { snoozed: 'Snoozed', settled: 'Settled' }

type SessionsViewProps = { now: number }

export const SessionsView = ({ now }: SessionsViewProps) => {
  const sessions = useWorkspace((state) => state.sessions)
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
  const byBucket = sessionsByBucket(sessions, filter, search, now)
  const parked = (['snoozed', 'settled'] as const).filter((bucket) => byBucket[bucket].length > 0)
  const filterName = filter === NO_PROJECT ? null : findProject(projects, filter)?.name
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 px-1.5 pt-1.5 pb-1">
        <div className="relative min-w-0 flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setSearch('')}
            placeholder="Search"
            aria-label="Search sessions"
            className="input-field h-7 w-full pr-6 pl-7 text-[13px]"
          />
          {search ? (
            <IconTooltip label="Clear search">
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch('')}
                className="icon-action absolute top-1/2 right-1 -translate-y-1/2"
              >
                <XIcon />
              </button>
            </IconTooltip>
          ) : null}
        </div>
        <ProjectFilter />
        <IconTooltip label="Schedules">
          <Link
            to="/sessions/schedules"
            aria-label="Schedules"
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <ClockIcon className="size-4" />
          </Link>
        </IconTooltip>
        <IconTooltip label="New session" command="session.new">
          <button
            type="button"
            aria-label="New session"
            onClick={() => setPaletteOpen(true)}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <SquarePenIcon className="size-4" />
          </button>
        </IconTooltip>
      </div>

      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!">
        <div className={cn('flex flex-col gap-1 pt-1.5 pr-2.5 pl-1.5', parked.length > 0 ? 'pb-1.5' : 'pb-2.5')}>
          {byBucket.active.map((session) => (
            <SessionRow key={session.id} session={session} now={now} />
          ))}
          {byBucket.active.length === 0 ? (
            <ListEmpty
              hasSessions={sessions.length > 0}
              query={query}
              filter={filter}
              filterName={filterName ?? null}
              onShowAll={() => setFilter(null)}
              onNewSession={() => setPaletteOpen(true)}
            />
          ) : null}
        </div>
      </ScrollArea>

      {parked.length > 0 ? (
        <div className="flex max-h-[55%] shrink-0 flex-col gap-1 overflow-y-auto px-1.5 pt-1 pb-2.5">
          {parked.map((bucket) => {
            const rows = byBucket[bucket]
            const shown = showAll[bucket] ? rows : rows.slice(0, PARKED_PAGE_SIZE)
            const hidden = rows.length - shown.length
            return (
              <section key={bucket} aria-label={PARKED_LABEL[bucket]} className="flex flex-col gap-1">
                <button
                  type="button"
                  aria-expanded={expanded[bucket]}
                  onClick={() => handleToggle(bucket)}
                  className="flex h-8 w-full shrink-0 items-center gap-1 rounded-lg px-2.5 text-[0.8125rem] text-muted-foreground hover:text-foreground"
                >
                  <ChevronRightIcon className={cn('size-3.5 transition-transform', expanded[bucket] && 'rotate-90')} />
                  {PARKED_LABEL[bucket]}
                  <span className="ml-auto tabular-nums">{rows.length}</span>
                </button>
                {expanded[bucket]
                  ? shown.map((session) => <ParkedRow key={session.id} session={session} bucket={bucket} now={now} />)
                  : null}
                {expanded[bucket] && hidden > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowAll((current) => ({ ...current, [bucket]: true }))}
                    className="h-8 shrink-0 rounded-lg px-2.5 text-left text-[0.8125rem] text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                  >
                    Show {hidden} more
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
  hasSessions: boolean
  query: string
  filter: ProjectChoice | null
  filterName: string | null
  onShowAll: () => void
  onNewSession: () => void
}

const ListEmpty = ({ hasSessions, query, filter, filterName, onShowAll, onNewSession }: ListEmptyProps) => {
  const newSessionKeys = useCommandKeys('session.new')

  const startDraft = useStartDraft()

  const handleAddProject = async () => {
    const project = await pickProjectFolder()
    if (project) startDraft(project.id)
  }

  if (query) {
    return <p className="px-2 py-3 text-[12px] text-muted-foreground">No sessions match “{query}”.</p>
  }
  if (filter !== null) {
    return (
      <Empty className="gap-3 p-4">
        <EmptyHeader>
          <EmptyDescription className="text-[12px]">
            {filterName ? `No active sessions in ${filterName}` : 'No active sessions without a project'}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="gap-1">
          <Button size="sm" onClick={() => startDraft(filter)} className="max-w-full">
            <span className="truncate">
              {filterName ? `New session in ${filterName}` : 'New session without a project'}
            </span>
          </Button>
          <Button variant="link" size="sm" onClick={onShowAll} className="text-muted-foreground">
            Show all projects
          </Button>
        </EmptyContent>
      </Empty>
    )
  }
  return (
    <Empty className="gap-3 p-4">
      <EmptyHeader>
        <EmptyTitle className="text-[13px]">{hasSessions ? 'No active sessions' : 'No sessions yet'}</EmptyTitle>
        <EmptyDescription className="text-[12px]">Start one in a project or in a scratch folder.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row flex-wrap justify-center gap-2">
        <Button variant="secondary" size="sm" onClick={onNewSession}>
          New session {newSessionKeys ? <ComboKeys combo={newSessionKeys} /> : null}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void handleAddProject()}>
          <FolderPlusIcon />
          Add project…
        </Button>
      </EmptyContent>
    </Empty>
  )
}
