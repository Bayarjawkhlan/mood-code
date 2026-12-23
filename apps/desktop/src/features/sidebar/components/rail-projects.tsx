import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { memo, useMemo, useState } from 'react'
import { useNewThread } from '@/features/new-thread/store'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useWorkspace } from '@/features/workspace/store'
import type { ParkedBucket, Thread } from '@/features/workspace/types'
import { pickProjectFolder } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, PlusIcon } from 'lucide-react'
import { PARKED_PAGE_SIZE } from '../constants'
import { createGroupReuse, railGroups } from '../groups'
import type { RailGroup } from '../groups'
import { useRail } from '../store'
import { railNodes } from '../tree'
import { useRailOrder } from '../use-rail-order'
import { parkedKey } from '../utils'
import { BranchGroup } from './branch-row'
import { ProjectFilter } from './project-filter'
import { ProjectHeader } from './project-header'
import { RailThreadRow } from './rail-thread-row'

const PARKED_LABEL: Record<ParkedBucket, MessageDescriptor> = { snoozed: msg`Snoozed`, settled: msg`Settled` }

export const RailProjects = ({ now }: { now: number }) => {
  const { t } = useLingui()
  const threads = useWorkspace((state) => state.threads)
  const projects = useWorkspace((state) => state.projects)
  const filter = useWorkspace((state) => state.projectFilter)
  const search = useWorkspace((state) => state.search)
  const setFilter = useWorkspace((state) => state.setProjectFilter)

  const openNewThread = useNewThread((state) => state.open)

  const order = useRailOrder()

  const [reuse] = useState(createGroupReuse)
  const groups = useMemo(
    () => reuse(railGroups(threads, projects, filter, search, now, order)),
    [reuse, threads, projects, filter, search, now, order]
  )

  const handleAddProject = async () => {
    const project = await pickProjectFolder()
    if (project) openNewThread(project.id)
  }

  const query = search.trim()
  return (
    <section aria-label={t`Projects`} className='flex flex-col gap-px'>
      <div className='flex h-7 items-center gap-1 pr-1 pl-2'>
        <span className='label'>
          <Trans>Projects</Trans>
        </span>
        <span aria-hidden className='mx-1 h-px flex-1 bg-line' />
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
      </div>
      {groups.map((group) => (
        <ProjectGroup key={group.key} group={group} now={now} />
      ))}
      {groups.length === 0 ? (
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
          <ParkedGroup groupKey={key} bucket='snoozed' threads={group.snoozed} now={now} />
          <ParkedGroup groupKey={key} bucket='settled' threads={group.settled} now={now} />
        </>
      )}
    </div>
  )
})

ProjectGroup.displayName = 'ProjectGroup'

type ParkedGroupProps = { groupKey: string; bucket: ParkedBucket; threads: Array<Thread>; now: number }

const ParkedGroup = ({ groupKey, bucket, threads, now }: ParkedGroupProps) => {
  const translate = useTranslate()
  const key = parkedKey(groupKey, bucket)
  const isOpen = useRail((state) => state.openParked.includes(key))
  const showsAll = useRail((state) => state.allParked.includes(key))
  const toggleParked = useRail((state) => state.toggleParked)
  const showAllParked = useRail((state) => state.showAllParked)

  if (threads.length === 0) return null

  const shown = showsAll ? threads : threads.slice(0, PARKED_PAGE_SIZE)
  const hidden = threads.length - shown.length
  const label = translate(PARKED_LABEL[bucket])
  return (
    <section aria-label={label} className='flex flex-col gap-px'>
      <button
        type='button'
        aria-expanded={isOpen}
        onClick={() => toggleParked(key)}
        className='flex h-8 shrink-0 items-center gap-2 rounded-[3px] pr-1.5 pl-2 text-[13px] text-muted-foreground focus-ring hover:bg-raise/60 hover:text-foreground'
      >
        <ChevronRightIcon className={cn('size-4 shrink-0 p-0.5 transition-transform', isOpen && 'rotate-90')} />
        <span className='min-w-0 flex-1 truncate text-left'>{label}</span>
        <span className='font-mono text-[11px] tabular-nums'>{threads.length}</span>
      </button>
      {isOpen
        ? shown.map((thread) => <RailThreadRow key={thread.id} thread={thread} now={now} bucket={bucket} showsBranch />)
        : null}
      {isOpen && hidden > 0 ? (
        <button
          type='button'
          onClick={() => showAllParked(key)}
          className='h-8 shrink-0 rounded-[3px] pl-8 text-left text-[12px] text-muted-foreground focus-ring hover:bg-raise/60 hover:text-foreground'
        >
          <Trans>Show {hidden} more</Trans>
        </button>
      ) : null}
    </section>
  )
}
