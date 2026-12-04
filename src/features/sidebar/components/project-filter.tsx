import { CheckIcon, FolderPlusIcon, LayersIcon, PinIcon, SettingsIcon } from 'lucide-react'
import { useState } from 'react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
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
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectChoice } from '@/features/workspace/types'
import {
  changeProjectImage,
  findProject,
  paletteProjects,
  pickProjectFolder,
  removeProject,
  resetProjectImage,
  revealProject
} from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { ALL_PROJECTS_VALUE, NO_PROJECT_VALUE } from '../constants'
import { filterItemValue, projectItemValue } from '../utils'

export const ProjectFilter = () => {
  const filter = useWorkspace((state) => state.projectFilter)
  const projects = useWorkspace((state) => state.projects)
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

  const current = findProject(projects, filter)
  const label =
    filter === null ? 'All projects' : filter === NO_PROJECT ? 'No project' : (current?.name ?? 'All projects')
  return (
    <>
      <Popover open={isOpen} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            title={`Showing: ${label}`}
            aria-label={`Filter by project, showing ${label}`}
            className="flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent"
          >
            {filter === null ? (
              <LayersIcon className="size-3.5 text-muted-foreground" />
            ) : (
              <ProjectAvatar project={current} size="sm" />
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-0">
          <Command defaultValue={filterItemValue(filter, current)}>
            <CommandInput placeholder="Filter projects…" />
            <CommandList className="max-h-80">
              <CommandEmpty>No project matches.</CommandEmpty>
              <CommandGroup>
                <CommandItem value="add project" onSelect={() => void handleAddProject()}>
                  <FolderPlusIcon className="text-muted-foreground" />
                  Add project…
                </CommandItem>
              </CommandGroup>
              <CommandGroup>
                <FilterItem value={ALL_PROJECTS_VALUE} isChecked={filter === null} onSelect={() => handleChoose(null)}>
                  <LayersIcon className="size-4 text-muted-foreground" />
                  All projects
                </FilterItem>
                <FilterItem
                  value={NO_PROJECT_VALUE}
                  isChecked={filter === NO_PROJECT}
                  onSelect={() => handleChoose(NO_PROJECT)}
                >
                  <ProjectAvatar project={null} size="sm" />
                  No project
                </FilterItem>
              </CommandGroup>
              {projects.length > 0 ? (
                <CommandGroup heading="Projects">
                  {paletteProjects(projects).map((project) =>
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
                      />
                    )
                  )}
                </CommandGroup>
              ) : null}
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
}

const ProjectRow = ({ project, isChecked, onSelect, onRename, onRemove }: ProjectRowProps) => {
  const updateProject = useWorkspace((state) => state.updateProject)

  const stop = (event: React.SyntheticEvent) => event.stopPropagation()

  return (
    <CommandItem
      value={projectItemValue(project)}
      onSelect={onSelect}
      title={project.path}
      className="group/project gap-2 pr-1 has-data-[state=open]:bg-muted [&>svg:last-child]:hidden"
    >
      <ProjectAvatar project={project} size="sm" />
      <span className="min-w-0 flex-1 truncate">{project.name}</span>
      {isChecked ? <CheckIcon className="size-3.5 group-hover/project:hidden" /> : null}
      <div
        className="flex items-center gap-0.5"
        onClick={stop}
        onPointerDown={stop}
        onKeyDown={stop}
        role="presentation"
      >
        <button
          type="button"
          aria-label={project.pinned ? `Unpin ${project.name}` : `Pin ${project.name}`}
          title={project.pinned ? 'Unpin' : 'Pin to top'}
          onClick={() => updateProject(project.id, { pinned: !project.pinned })}
          className={cn(
            'icon-action',
            !project.pinned && 'hidden group-hover/project:flex group-data-selected/project:flex'
          )}
        >
          <PinIcon className={cn(project.pinned && 'fill-current')} />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`${project.name} settings`}
              className="icon-action hidden group-hover/project:flex group-data-selected/project:flex data-[state=open]:flex"
            >
              <SettingsIcon />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="right" className="min-w-44">
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={onRename}>Rename</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void changeProjectImage(project)}>Change image…</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void resetProjectImage(project)}>Reset image</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => revealProject(project)}>Reveal in Finder</DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                Remove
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
  const updateProject = useWorkspace((state) => state.updateProject)

  const [name, setName] = useState(project.name)

  const handleCommit = () => {
    const trimmed = name.trim()
    if (trimmed && trimmed !== project.name) updateProject(project.id, { name: trimmed })
    onDone()
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.key === 'Enter') handleCommit()
    if (event.key === 'Escape') onDone()
  }

  return (
    <div className="flex items-center gap-2 rounded-lg px-2 py-1">
      <ProjectAvatar project={project} size="sm" />
      <input
        autoFocus
        value={name}
        aria-label="Project name"
        onChange={(event) => setName(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={handleCommit}
        onFocus={(event) => event.target.select()}
        className="input-field h-6 min-w-0 flex-1 px-1.5 text-[13px]"
      />
    </div>
  )
}

type RemoveProjectDialogProps = { project: Project | null; onClose: () => void }

const RemoveProjectDialog = ({ project, onClose }: RemoveProjectDialogProps) => {
  const sessionCount = useWorkspace(
    (state) => state.sessions.filter((session) => project !== null && session.projectId === project.id).length
  )

  return (
    <AlertDialog open={project !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {project?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {sessionCount === 0
              ? 'The folder stays on disk.'
              : `Its ${sessionCount} ${sessionCount === 1 ? 'session is' : 'sessions are'} removed from the list. The folder stays on disk.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => project && removeProject(project)}>
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
