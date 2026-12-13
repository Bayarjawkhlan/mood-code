import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useEnvironments } from '@/features/environments/store'
import { withEnvironment } from '@/features/environments/utils'
import { revealInFinder } from '@/features/files/utils'
import { useNewThread } from '@/features/new-thread/store'
import { nestSubThreads } from '@/features/orchestration/views'
import { useSettingsPage } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { RemoveProjectDialog } from '@/features/workspace/components/remove-project-dialog'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { ParkedBucket, Project, Thread } from '@/features/workspace/types'
import { changeProjectImage, detectProjectIcon, pickProjectFolder } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import {
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FolderOpenIcon,
  ImageIcon,
  PinOffIcon,
  PlusIcon,
  ScanSearchIcon,
  SettingsIcon,
  XIcon
} from 'lucide-react'
import { PARKED_PAGE_SIZE } from '../constants'
import { useRail } from '../store'
import type { RailGroup } from '../utils'
import { parkedKey, railGroups } from '../utils'
import { ProjectFilter } from './project-filter'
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

  const handleAddProject = async () => {
    const project = await pickProjectFolder()
    if (project) openNewThread(project.id)
  }

  const groups = railGroups(threads, projects, filter, search, now)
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

const ProjectGroup = ({ group, now }: { group: RailGroup; now: number }) => {
  const { t } = useLingui()
  const environments = useEnvironments((state) => state.environments)
  const isCollapsed = useRail((state) => state.collapsedProjects.includes(group.key))
  const toggleProject = useRail((state) => state.toggleProject)

  const openNewThread = useNewThread((state) => state.open)

  const { project } = group
  const name = project ? withEnvironment(project.name, project.environmentId, environments) : t`No project`
  return (
    <div className='flex flex-col gap-px'>
      <div className='group/project relative flex h-7 items-center gap-2 rounded-[3px] pr-1 pl-2 hover:bg-raise/60 has-data-[state=open]:bg-raise/60'>
        <button
          type='button'
          aria-expanded={!isCollapsed}
          aria-label={name}
          onClick={() => toggleProject(group.key)}
          className='absolute inset-0 rounded-[3px] outline-none focus-visible:ring-1 focus-visible:ring-ring'
        />
        <ProjectAvatar project={project} size='sm' className='pointer-events-none' />
        <span className='pointer-events-none min-w-0 flex-1 truncate text-[13px] text-foreground'>{name}</span>
        {isCollapsed && group.active.length > 0 ? (
          <span className='pointer-events-none font-mono text-[11px] text-muted-foreground group-hover/project:hidden'>
            {group.active.length}
          </span>
        ) : null}
        <div className='relative hidden items-center gap-0.5 group-focus-within/project:flex group-hover/project:flex group-has-data-[state=open]/project:flex'>
          <IconTooltip label={project ? t`New thread in ${name}` : t`New thread without a project`}>
            <button
              type='button'
              aria-label={project ? t`New thread in ${name}` : t`New thread without a project`}
              onClick={() => openNewThread(project?.id ?? NO_PROJECT)}
              className='icon-action'
            >
              <PlusIcon />
            </button>
          </IconTooltip>
          {project ? <ProjectMenu project={project} isCollapsed={isCollapsed} groupKey={group.key} /> : null}
        </div>
      </div>
      {isCollapsed ? null : (
        <>
          {nestSubThreads(group.active).map(({ thread, depth }) => (
            <RailThreadRow key={thread.id} thread={thread} now={now} depth={depth} bucket='active' />
          ))}
          <ParkedGroup groupKey={group.key} bucket='snoozed' threads={group.snoozed} now={now} />
          <ParkedGroup groupKey={group.key} bucket='settled' threads={group.settled} now={now} />
        </>
      )}
    </div>
  )
}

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
        className='flex h-7 shrink-0 items-center gap-2 rounded-[3px] pr-1.5 pl-2 text-[13px] text-muted-foreground focus-ring hover:bg-raise/60 hover:text-foreground'
      >
        <ChevronRightIcon className={cn('size-4 shrink-0 p-0.5 transition-transform', isOpen && 'rotate-90')} />
        <span className='min-w-0 flex-1 truncate text-left'>{label}</span>
        <span className='font-mono text-[11px] tabular-nums'>{threads.length}</span>
      </button>
      {isOpen
        ? shown.map((thread) => <RailThreadRow key={thread.id} thread={thread} now={now} bucket={bucket} />)
        : null}
      {isOpen && hidden > 0 ? (
        <button
          type='button'
          onClick={() => showAllParked(key)}
          className='h-7 shrink-0 rounded-[3px] pl-8 text-left text-[12px] text-muted-foreground focus-ring hover:bg-raise/60 hover:text-foreground'
        >
          <Trans>Show {hidden} more</Trans>
        </button>
      ) : null}
    </section>
  )
}

type ProjectMenuProps = { project: Project; isCollapsed: boolean; groupKey: string }

const ProjectMenu = ({ project, isCollapsed, groupKey }: ProjectMenuProps) => {
  const { t } = useLingui()
  const updateProject = useWorkspace((state) => state.updateProject)
  const toggleProject = useRail((state) => state.toggleProject)

  const [removing, setRemoving] = useState<Project | null>(null)

  const openNewThread = useNewThread((state) => state.open)

  const isLocal = project.environmentId === undefined
  return (
    <>
      <DropdownMenu>
        <IconTooltip label={t`Project options`}>
          <DropdownMenuTrigger asChild>
            <button type='button' aria-label={t`${project.name} options`} className='icon-action'>
              <EllipsisIcon />
            </button>
          </DropdownMenuTrigger>
        </IconTooltip>
        <DropdownMenuContent align='start' side='right' className='min-w-52'>
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => openNewThread(project.id)}>
              <PlusIcon />
              <Trans>New thread</Trans>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {isLocal ? (
              <DropdownMenuItem onSelect={() => updateProject(project.id, { pinned: !project.pinned })}>
                {project.pinned ? <PinOffIcon /> : <ArrowUpIcon />}
                {project.pinned ? <Trans>Unpin from top</Trans> : <Trans>Pin to top</Trans>}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onSelect={() => toggleProject(groupKey)}>
              {isCollapsed ? <ChevronRightIcon /> : <ChevronDownIcon />}
              {isCollapsed ? <Trans>Expand</Trans> : <Trans>Collapse</Trans>}
            </DropdownMenuItem>
          </DropdownMenuGroup>
          {isLocal ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => void changeProjectImage(project)}>
                  <ImageIcon />
                  <Trans>Change image…</Trans>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void detectProjectIcon(project)}>
                  <ScanSearchIcon />
                  <Trans>Detect icon again</Trans>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => useSettingsPage.getState().openProject(project.id)}>
                  <SettingsIcon />
                  <Trans>Project settings…</Trans>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => revealInFinder(project.path)}>
                  <FolderOpenIcon />
                  <Trans>Reveal in Finder</Trans>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem variant='destructive' onSelect={() => setRemoving(project)}>
                  <XIcon />
                  <Trans>Remove…</Trans>
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {isLocal ? <RemoveProjectDialog project={removing} onClose={() => setRemoving(null)} /> : null}
    </>
  )
}
