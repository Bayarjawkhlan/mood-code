import { Trans, useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { memo, useMemo } from 'react'
import { useNewThread } from '@/features/new-thread/store'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTabs } from '@/features/tabs/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { pickProjectFolder } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, PlusIcon } from 'lucide-react'
import { SNOOZED_PAGE_SIZE } from '../constants'
import type { RailGroup } from '../groups'
import { sectionRows, urgentRing } from '../sections'
import { useRail } from '../store'
import { railNodes, summaryRing } from '../tree'
import { useNeedsYou } from '../use-needs-you'
import { useSection } from '../use-section'
import { BranchGroup } from './branch-row'
import { ProjectFilter } from './project-filter'
import { ProjectHeader } from './project-header'
import { RailThreadRow } from './rail-thread-row'
import { SectionHeader } from './section-header'
import { ShowMoreButton } from './show-more-button'

type RailProjectsProps = { groups: ReadonlyArray<RailGroup>; now: number; hasOtherMatches: boolean }

export const RailProjects = ({ groups, now, hasOtherMatches }: RailProjectsProps) => {
  const { t } = useLingui()
  const filter = useWorkspace((state) => state.projectFilter)
  const search = useWorkspace((state) => state.search)
  const setFilter = useWorkspace((state) => state.setProjectFilter)

  const openNewThread = useNewThread((state) => state.open)
  const showWholeSection = useRail((state) => state.showWholeSection)
  const tabs = useTabs((state) => state.threadIds)
  const opened = useWorkspace(
    useShallow((state) =>
      state.threads.filter((thread) => tabs.includes(thread.id)).map((thread): string => thread.projectId ?? NO_PROJECT)
    )
  )
  const rings = useGroupRings(groups)

  const handleAddProject = async () => {
    const project = await pickProjectFolder()
    if (!project) return
    showWholeSection('projects')
    openNewThread(project.id)
  }

  const query = search.trim()
  const isSearching = query !== '' || filter !== null
  const { isFolded, showsAll } = useSection('projects', isSearching)
  const { shown, more } = sectionRows(groups, {
    isFolded,
    showsAll,
    isOpened: (group) => opened.includes(group.key),
    needsYou: (group) => rings.get(group.key) === 'needsYou'
  })
  return (
    <section data-tour='projects' aria-label={t`Projects`} className='flex flex-col gap-px'>
      <SectionHeader
        id='projects'
        label={t`Projects`}
        isFolded={isFolded}
        isLocked={isSearching}
        count={groups.filter((group) => group.project !== null).length}
        ring={urgentRing([...rings.values()])}
      >
        <ProjectFilter />
        <IconTooltip label={t`Add project…`} command='general.addProject'>
          <button
            type='button'
            aria-label={t`Add project…`}
            onClick={() => void handleAddProject()}
            className='flex size-7 shrink-0 items-center justify-center rounded-[3px] text-muted-foreground hover:bg-raise hover:text-foreground [&_svg]:size-3.5'
          >
            <PlusIcon />
          </button>
        </IconTooltip>
      </SectionHeader>
      {shown.map((group) => (
        <ProjectGroup key={group.key} group={group} now={now} />
      ))}
      {more > 0 ? <ShowMoreButton hidden={more} onClick={() => showWholeSection('projects')} /> : null}
      {groups.length === 0 && !isFolded && !(query && hasOtherMatches) ? (
        <p className='px-2 py-2 text-[12px] text-muted-foreground'>
          {query ? (
            <Trans>No threads match “{query}”.</Trans>
          ) : filter !== null ? (
            <button type='button' onClick={() => setFilter(null)} className='text-left hover:text-foreground'>
              <Trans>No threads here. Show all projects</Trans>
            </button>
          ) : (
            <Trans>Add a project, or start a thread in a scratch folder.</Trans>
          )}
        </p>
      ) : null}
    </section>
  )
}

const useGroupRings = (groups: ReadonlyArray<RailGroup>) => {
  const needsYou = useNeedsYou()

  return useMemo(
    () => new Map(groups.map(({ key, active, snoozed }) => [key, summaryRing([...active, ...snoozed], needsYou)])),
    [groups, needsYou]
  )
}

const ProjectGroup = memo(({ group, now }: { group: RailGroup; now: number }) => {
  const isCollapsed = useRail((state) => !state.expandedProjects.includes(group.key))
  const mark = useRail((state) => (state.projectMark?.id === group.key ? state.projectMark.side : null))
  const grouping = useSettings((state) => state.threadGrouping)

  const { key, project, active } = group
  const nodes = useMemo(
    () => (isCollapsed ? [] : railNodes(active, project, key, grouping)),
    [isCollapsed, active, project, key, grouping]
  )
  return (
    <div
      data-project-key={key}
      className={cn(
        'relative flex flex-col gap-px',
        mark === 'before' && 'before:absolute before:inset-x-1 before:-top-px before:h-0.5 before:bg-signal',
        mark === 'after' && 'after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:bg-signal'
      )}
    >
      <ProjectHeader group={group} isCollapsed={isCollapsed} />
      {isCollapsed ? null : (
        <>
          {nodes.map((node) =>
            node.kind === 'thread' ? (
              <RailThreadRow
                key={node.thread.id}
                thread={node.thread}
                now={now}
                depth={node.depth}
                bucket='active'
                showsBranch
              />
            ) : project ? (
              <BranchGroup key={node.key} node={node} project={project} now={now} />
            ) : null
          )}
          <SnoozedGroup groupKey={key} threads={group.snoozed} now={now} />
        </>
      )}
    </div>
  )
})

ProjectGroup.displayName = 'ProjectGroup'

type SnoozedGroupProps = { groupKey: string; threads: Array<Thread>; now: number }

const SnoozedGroup = ({ groupKey, threads, now }: SnoozedGroupProps) => {
  const { t } = useLingui()
  const isOpen = useRail((state) => state.openSnoozed.includes(groupKey))
  const showsAll = useRail((state) => state.allSnoozed.includes(groupKey))
  const toggleSnoozed = useRail((state) => state.toggleSnoozed)
  const showAllSnoozed = useRail((state) => state.showAllSnoozed)

  if (threads.length === 0) return null

  const shown = showsAll ? threads : threads.slice(0, SNOOZED_PAGE_SIZE)
  const hidden = threads.length - shown.length
  return (
    <section aria-label={t`Snoozed`} className='flex flex-col gap-px'>
      <button
        type='button'
        aria-expanded={isOpen}
        onClick={() => toggleSnoozed(groupKey)}
        className='flex h-8 shrink-0 items-center gap-2 rounded-[3px] pr-1.5 pl-2 text-[13px] text-muted-foreground focus-ring hover:bg-raise/60 hover:text-foreground'
      >
        <ChevronRightIcon className={cn('size-4 shrink-0 p-0.5 transition-transform', isOpen && 'rotate-90')} />
        <span className='min-w-0 flex-1 truncate text-left'>
          <Trans>Snoozed</Trans>
        </span>
        <span className='font-mono text-[11px] tabular-nums'>{threads.length}</span>
      </button>
      {isOpen
        ? shown.map((thread) => (
            <RailThreadRow key={thread.id} thread={thread} now={now} bucket='snoozed' showsBranch />
          ))
        : null}
      {isOpen && hidden > 0 ? <ShowMoreButton hidden={hidden} onClick={() => showAllSnoozed(groupKey)} /> : null}
    </section>
  )
}
