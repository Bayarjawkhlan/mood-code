import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useEnvironments } from '@/features/environments/store'
import { remoteProjectGroups, withEnvironment } from '@/features/environments/utils'
import { useSettingsDialog } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { RemoveProjectDialog } from '@/features/workspace/components/remove-project-dialog'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectChoice } from '@/features/workspace/types'
import {
  changeProjectImage,
  detectProjectIcon,
  findProject,
  localProjects,
  paletteProjects,
  pickProjectFolder
} from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { CheckIcon, FolderPlusIcon, LayersIcon, PinIcon, SettingsIcon } from 'lucide-react'
import { ALL_PROJECTS_VALUE, NO_PROJECT_VALUE } from '../constants'
import { filterItemValue, projectItemValue } from '../utils'

export const ProjectFilter = () => {
  const { t } = useLingui()
  const filter = useWorkspace((state) => state.projectFilter)
  const projects = useWorkspace((state) => state.projects)
  const environments = useEnvironments((state) => state.environments)
  const setFilter = useWorkspace((state) => state.setProjectFilter)

  const [isOpen, setOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Project | null>(null)

  const handleChoose = (choice: ProjectChoice | null) => {
    setFilter(choice)
    setOpen(false)
  }

  const handleAddProject = async () => {
    setOpen(false)
    const project = await pickProjectFolder()
    if (project) setFilter(project.id)
  }

  const handleOpenChange = (open: boolean) => {
    setOpen(open)
    if (!open) setRenamingId(null)
  }

  const handleOpenSettings = (project: Project) => {
    setOpen(false)
    useSettingsDialog.getState().openProject(project.id)
  }

  const current = findProject(projects, filter)
  const label =
    filter === null
      ? t`All projects`
      : filter === NO_PROJECT
        ? t`No project`
        : current
          ? withEnvironment(current.name, current.environmentId, environments)
          : t`All projects`
  const remoteGroups = remoteProjectGroups(projects, environments)
  return (
    <>
      <Popover open={isOpen} onOpenChange={handleOpenChange}>
        <IconTooltip label={t`Showing: ${label}`}>
          <PopoverTrigger asChild>
            <button
              type='button'
              aria-label={t`Filter by project, showing ${label}`}
              className='flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent'
            >
              {filter === null ? (
                <LayersIcon className='size-3.5 text-muted-foreground' />
              ) : (
                <ProjectAvatar project={current} size='sm' />
              )}
            </button>
          </PopoverTrigger>
        </IconTooltip>
        <PopoverContent align='start' className='w-72 p-0'>
          <Command defaultValue={filterItemValue(filter, current)}>
            <CommandInput placeholder={t`Filter projects…`} />
            <CommandList className='max-h-80'>
              <CommandEmpty>
                <Trans>No project matches.</Trans>
              </CommandEmpty>
              <CommandGroup>
                <CommandItem value='add project' keywords={[t`Add project…`]} onSelect={() => void handleAddProject()}>
                  <FolderPlusIcon className='text-muted-foreground' />
                  <Trans>Add project…</Trans>
                </CommandItem>
              </CommandGroup>
              <CommandGroup>
                <FilterItem value={ALL_PROJECTS_VALUE} isChecked={filter === null} onSelect={() => handleChoose(null)}>
                  <LayersIcon className='size-4 text-muted-foreground' />
                  <Trans>All projects</Trans>
                </FilterItem>
                <FilterItem
                  value={NO_PROJECT_VALUE}
                  isChecked={filter === NO_PROJECT}
                  onSelect={() => handleChoose(NO_PROJECT)}
                >
                  <ProjectAvatar project={null} size='sm' />
                  <Trans>No project</Trans>
                </FilterItem>
              </CommandGroup>
              {localProjects(projects).length > 0 ? (
                <CommandGroup heading={t`Projects`}>
                  {paletteProjects(localProjects(projects)).map((project) =>
                    project.id === renamingId ? (
                      <RenameRow key={project.id} project={project} onDone={() => setRenamingId(null)} />
                    ) : (
                      <ProjectRow
                        key={project.id}
                        project={project}
                        isChecked={filter === project.id}
                        onSelect={() => handleChoose(project.id)}
                        onRename={() => setRenamingId(project.id)}
                        onRemove={() => setRemoving(project)}
                        onOpenSettings={() => handleOpenSettings(project)}
                      />
                    )
                  )}
                </CommandGroup>
              ) : null}
              {remoteGroups.map(({ environment, projects: group }) => (
                <CommandGroup key={environment.id} heading={environment.name}>
                  {group.map((project) => (
                    <FilterItem
                      key={project.id}
                      value={`${projectItemValue(project)} ${environment.name}`}
                      isChecked={filter === project.id}
                      onSelect={() => handleChoose(project.id)}
                    >
                      <ProjectAvatar project={project} size='sm' />
                      <span className='min-w-0 truncate'>{project.name}</span>
                    </FilterItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <RemoveProjectDialog project={removing} onClose={() => setRemoving(null)} />
    </>
  )
}

type FilterItemProps = { value: string; isChecked: boolean; onSelect: () => void; children: React.ReactNode }

const FilterItem = ({ value, isChecked, onSelect, children }: FilterItemProps) => (
  <CommandItem value={value} onSelect={onSelect} data-checked={isChecked}>
    {children}
  </CommandItem>
)

type ProjectRowProps = {
  project: Project
  isChecked: boolean
  onSelect: () => void
  onRename: () => void
  onRemove: () => void
  onOpenSettings: () => void
}

const ProjectRow = ({ project, isChecked, onSelect, onRename, onRemove, onOpenSettings }: ProjectRowProps) => {
  const { t } = useLingui()
  const updateProject = useWorkspace((state) => state.updateProject)

  const stop = (event: React.SyntheticEvent) => event.stopPropagation()

  return (
    <CommandItem
      value={projectItemValue(project)}
      onSelect={onSelect}
      title={project.remotePath ?? project.path}
      className='group/project gap-2 pr-1 has-data-[state=open]:bg-muted [&>svg:last-child]:hidden'
    >
      <ProjectAvatar project={project} size='sm' />
      <span className='min-w-0 flex-1 truncate'>{project.name}</span>
      {isChecked ? <CheckIcon className='size-3.5 group-hover/project:hidden' /> : null}
      <div
        className='flex items-center gap-0.5'
        onClick={stop}
        onPointerDown={stop}
        onKeyDown={stop}
        role='presentation'
      >
        <IconTooltip label={project.pinned ? t`Unpin` : t`Pin to top`} side='right'>
          <button
            type='button'
            aria-label={project.pinned ? t`Unpin ${project.name}` : t`Pin ${project.name}`}
            onClick={() => updateProject(project.id, { pinned: !project.pinned })}
            className={cn(
              'icon-action',
              !project.pinned && 'hidden group-hover/project:flex group-data-selected/project:flex'
            )}
          >
            <PinIcon className={cn(project.pinned && 'fill-current')} />
          </button>
        </IconTooltip>
        <DropdownMenu>
          <IconTooltip label={t`Project options`} side='right'>
            <DropdownMenuTrigger asChild>
              <button
                type='button'
                aria-label={t`${project.name} settings`}
                className='icon-action hidden group-hover/project:flex group-data-selected/project:flex data-[state=open]:flex'
              >
                <SettingsIcon />
              </button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align='start' side='right' className='min-w-44'>
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={onRename}>
                <Trans>Rename</Trans>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void changeProjectImage(project)}>
                <Trans>Change image…</Trans>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void detectProjectIcon(project)}>
                <Trans>Detect icon again</Trans>
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={onOpenSettings}>
                <Trans>Project settings…</Trans>
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem variant='destructive' onSelect={onRemove}>
                <Trans>Remove</Trans>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </CommandItem>
  )
}

type RenameRowProps = { project: Project; onDone: () => void }

const RenameRow = ({ project, onDone }: RenameRowProps) => {
  const { t } = useLingui()
  const updateProject = useWorkspace((state) => state.updateProject)

  const [name, setName] = useState(project.name)

  const handleCommit = () => {
    const trimmed = name.trim()
    if (trimmed && trimmed !== project.name) updateProject(project.id, { name: trimmed })
    onDone()
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') handleCommit()
    if (event.key === 'Escape') onDone()
  }

  return (
    <div className='flex items-center gap-2 rounded-lg px-2 py-1'>
      <ProjectAvatar project={project} size='sm' />
      <input
        autoFocus
        value={name}
        aria-label={t`Project name`}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={handleCommit}
        onFocus={(event) => event.target.select()}
        className='h-6 min-w-0 flex-1 input-field px-1.5 text-[13px]'
      />
    </div>
  )
}
