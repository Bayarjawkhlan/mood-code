import { ChevronRightIcon, SearchIcon, SquarePenIcon, XIcon } from 'lucide-react'
import { Fragment, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Kbd } from '@/components/ui/kbd'
import { ScrollArea } from '@/components/ui/scroll-area'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Session, SessionBucket } from '@/features/workspace/types'
import { findProject, sessionBucket } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { ProjectFilter } from './project-filter'
import { ParkedRow, SessionRow } from './session-row'

type ParkedBucket = Exclude<SessionBucket, 'active'>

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

  const query = search.trim().toLowerCase()
  const matches = (session: Session) =>
    (filter === null || (filter === NO_PROJECT ? session.projectId === null : session.projectId === filter)) &&
    (!query || session.title.toLowerCase().includes(query))
  const visible = sessions.filter(matches).sort((a, b) => b.updatedAt - a.updatedAt)
  const byBucket: Record<SessionBucket, Array<Session>> = { active: [], snoozed: [], settled: [] }
  for (const session of visible) byBucket[sessionBucket(session, now)].push(session)
  const parked = (['snoozed', 'settled'] as const).filter((bucket) => byBucket[bucket].length > 0)
  const isSettledHeaderSticky = byBucket.settled.length > 0 && !expanded.settled
  const topStickyBucket = parked.find((bucket) => !expanded[bucket])
  const filterName = filter === NO_PROJECT ? null : findProject(projects, filter)?.name
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 px-1.5 pt-1.5 pb-1">
        <ProjectFilter />
        <div className="relative min-w-0 flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setSearch('')}
            placeholder="Search"
            aria-label="Search sessions"
            className="h-7 w-full rounded-md border border-transparent bg-input/60 pr-6 pl-7 text-[13px] outline-none placeholder:text-muted-foreground focus-visible:border-ring/60"
          />
          {search ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearch('')}
              className="icon-action absolute top-1/2 right-1 -translate-y-1/2"
            >
              <XIcon />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          title="New session (⌘N)"
          aria-label="New session"
          onClick={() => setPaletteOpen(true)}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
        >
          <SquarePenIcon className="size-4" />
        </button>
      </div>

      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!">
        <div className="flex flex-col pr-2.5 pb-1.5 pl-1.5">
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
          {parked.length > 0 ? <div className="h-2 shrink-0" /> : null}
          {parked.map((bucket) => (
            <Fragment key={bucket}>
              <button
                type="button"
                aria-expanded={expanded[bucket]}
                onClick={() => setExpanded((current) => ({ ...current, [bucket]: !current[bucket] }))}
                className={cn(
                  'flex h-7 w-full items-center gap-1 rounded-md bg-sidebar px-2 text-[12px] text-muted-foreground hover:text-foreground',
                  !expanded[bucket] && 'sticky z-10',
                  !expanded[bucket] && (bucket === 'snoozed' && isSettledHeaderSticky ? 'bottom-7' : 'bottom-0'),
                  bucket === topStickyBucket && 'rounded-t-none border-t'
                )}
              >
                <ChevronRightIcon className={cn('size-3.5 transition-transform', expanded[bucket] && 'rotate-90')} />
                {PARKED_LABEL[bucket]}
                <span className="ml-auto tabular-nums">{byBucket[bucket].length}</span>
              </button>
              {expanded[bucket]
                ? byBucket[bucket].map((session) => (
                    <ParkedRow key={session.id} session={session} bucket={bucket} now={now} />
                  ))
                : null}
            </Fragment>
          ))}
        </div>
      </ScrollArea>
    </div>
  )
}

type ListEmptyProps = {
  hasSessions: boolean
  query: string
  filter: string | null
  filterName: string | null
  onShowAll: () => void
  onNewSession: () => void
}

const ListEmpty = ({ hasSessions, query, filter, filterName, onShowAll, onNewSession }: ListEmptyProps) => {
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
        <EmptyContent>
          <Button variant="secondary" size="sm" onClick={onShowAll}>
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
      <EmptyContent>
        <Button variant="secondary" size="sm" onClick={onNewSession}>
          New session <Kbd>⌘N</Kbd>
        </Button>
      </EmptyContent>
    </Empty>
  )
}
