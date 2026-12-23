import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useEnvironments } from '@/features/environments/store'
import { withEnvironment } from '@/features/environments/utils'
import { revealInFinder } from '@/features/files/utils'
import { useNewThread } from '@/features/new-thread/store'
import { useSettingsPage } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { RemoveProjectDialog } from '@/features/workspace/components/remove-project-dialog'
import { NO_PROJECT } from '@/features/workspace/constants'
import { isHidden } from '@/features/workspace/hidden'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { changeProjectImage, detectProjectIcon } from '@/features/workspace/utils'
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  EyeIcon,
  EyeOffIcon,
  FolderOpenIcon,
  ImageIcon,
  MoveDownIcon,
  MoveUpIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  ScanSearchIcon,
  SettingsIcon,
  XIcon
} from 'lucide-react'
import type { RailGroup } from '../groups'
import { isAfterPlaceDrag } from '../place-drag'
import { projectNeighbour, startProjectDrag, stepProject } from '../project-place'
import { useRail } from '../store'
import { hideProject, setProjectHidden } from '../utils'
import { CONTEXT_PARTS, DROPDOWN_PARTS } from './menu-parts'
import type { MenuParts } from './menu-parts'

type ProjectHeaderProps = { group: RailGroup; isCollapsed: boolean }

export const ProjectHeader = ({ group, isCollapsed }: ProjectHeaderProps) => {
  const { t } = useLingui()
  const environments = useEnvironments((state) => state.environments)
  const toggleProject = useRail((state) => state.toggleProject)
  const openNewThread = useNewThread((state) => state.open)

  const [removing, setRemoving] = useState<Project | null>(null)

  const { project } = group
  const name = project ? withEnvironment(project.name, project.environmentId, environments) : t`No project`
  const newThreadLabel = project ? t`New thread in ${name}` : t`New thread without a project`
  const header = (
    <div
      onPointerDown={project ? (event) => startProjectDrag(event, project) : undefined}
      className='group/project relative flex h-8 shrink-0 items-center gap-2.5 rounded-[3px] pr-1.5 pl-2 hover:bg-raise/60 has-data-[state=open]:bg-raise/60 data-[state=open]:bg-raise/60'
    >
      <button
        type='button'
        aria-expanded={!isCollapsed}
        aria-label={name}
        onClick={() => {
          if (!isAfterPlaceDrag()) toggleProject(group.key)
        }}
        className='absolute inset-0 rounded-[3px] outline-none focus-visible:ring-1 focus-visible:ring-ring'
      />
      <ProjectAvatar project={project} size='sm' className='pointer-events-none' />
      <span className='pointer-events-none min-w-0 flex-1 truncate text-[13px] text-foreground'>{name}</span>
      {project && isHidden(project) ? (
        <EyeOffIcon
          role='img'
          aria-label={t`Hidden from the sidebar`}
          className='pointer-events-none size-3.5 shrink-0 text-muted-foreground'
        />
      ) : null}
      {isCollapsed && group.active.length > 0 ? (
        <span className='pointer-events-none font-mono text-[11px] text-muted-foreground group-focus-within/project:hidden group-hover/project:hidden'>
          {group.active.length}
        </span>
      ) : null}
      <div className='relative hidden items-center gap-0.5 group-focus-within/project:flex group-hover/project:flex has-[[aria-haspopup=menu][aria-expanded=true]]:flex'>
        <IconTooltip label={newThreadLabel}>
          <button
            type='button'
            aria-label={newThreadLabel}
            onClick={() => openNewThread(project?.id ?? NO_PROJECT)}
            className='icon-action'
          >
            <PlusIcon />
          </button>
        </IconTooltip>
        {project ? (
          <DropdownMenu>
            <IconTooltip label={t`Project options`}>
              <DropdownMenuTrigger asChild>
                <button type='button' aria-label={t`${project.name} options`} className='icon-action'>
                  <EllipsisIcon />
                </button>
              </DropdownMenuTrigger>
            </IconTooltip>
            <DropdownMenuContent align='start' side='right' className='min-w-52'>
              <ProjectMenuItems
                parts={DROPDOWN_PARTS}
                project={project}
                groupKey={group.key}
                isCollapsed={isCollapsed}
                onRemove={() => setRemoving(project)}
              />
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  )
  if (!project) return header
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>{header}</ContextMenuTrigger>
        <ContextMenuContent className='min-w-52'>
          <ProjectMenuItems
            parts={CONTEXT_PARTS}
            project={project}
            groupKey={group.key}
            isCollapsed={isCollapsed}
            onRemove={() => setRemoving(project)}
          />
        </ContextMenuContent>
      </ContextMenu>
      {project.environmentId === undefined ? (
        <RemoveProjectDialog project={removing} onClose={() => setRemoving(null)} />
      ) : null}
    </>
  )
}

type ProjectMenuItemsProps = {
  parts: MenuParts
  project: Project
  groupKey: string
  isCollapsed: boolean
  onRemove: () => void
}

const ProjectMenuItems = ({
  parts: { Group, Item, Separator },
  project,
  groupKey,
  isCollapsed,
  onRemove
}: ProjectMenuItemsProps) => {
  const updateProject = useWorkspace((state) => state.updateProject)
  const toggleProject = useRail((state) => state.toggleProject)
  const openNewThread = useNewThread((state) => state.open)

  const isLocal = project.environmentId === undefined
  const hidden = isHidden(project)
  return (
    <>
      <Group>
        <Item onSelect={() => openNewThread(project.id)}>
          <PlusIcon />
          <Trans>New thread</Trans>
        </Item>
      </Group>
      <Separator />
      <Group>
        {isLocal ? (
          <Item onSelect={() => updateProject(project.id, { pinned: !project.pinned })}>
            {project.pinned ? <PinOffIcon /> : <PinIcon />}
            {project.pinned ? <Trans>Unpin from top</Trans> : <Trans>Pin to top</Trans>}
          </Item>
        ) : null}
        <Item disabled={!projectNeighbour(project.id, -1)} onSelect={() => stepProject(project.id, -1)}>
          <MoveUpIcon />
          <Trans>Move up</Trans>
        </Item>
        <Item disabled={!projectNeighbour(project.id, 1)} onSelect={() => stepProject(project.id, 1)}>
          <MoveDownIcon />
          <Trans>Move down</Trans>
        </Item>
        <Item onSelect={() => toggleProject(groupKey)}>
          {isCollapsed ? <ChevronRightIcon /> : <ChevronDownIcon />}
          {isCollapsed ? <Trans>Expand</Trans> : <Trans>Collapse</Trans>}
        </Item>
        <Item onSelect={() => (hidden ? setProjectHidden(project, false) : hideProject(project))}>
          {hidden ? <EyeIcon /> : <EyeOffIcon />}
          {hidden ? <Trans>Show project</Trans> : <Trans>Hide project</Trans>}
        </Item>
      </Group>
      {isLocal ? (
        <>
          <Separator />
          <Group>
            <Item onSelect={() => void changeProjectImage(project)}>
              <ImageIcon />
              <Trans>Change image…</Trans>
            </Item>
            <Item onSelect={() => void detectProjectIcon(project)}>
              <ScanSearchIcon />
              <Trans>Detect icon again</Trans>
            </Item>
            <Item onSelect={() => useSettingsPage.getState().openProject(project.id)}>
              <SettingsIcon />
              <Trans>Project settings…</Trans>
            </Item>
            <Item onSelect={() => revealInFinder(project.path)}>
              <FolderOpenIcon />
              <Trans>Reveal in Finder</Trans>
            </Item>
          </Group>
          <Separator />
          <Group>
            <Item variant='destructive' onSelect={onRemove}>
              <XIcon />
              <Trans>Remove…</Trans>
            </Item>
          </Group>
        </>
      ) : null}
    </>
  )
}
