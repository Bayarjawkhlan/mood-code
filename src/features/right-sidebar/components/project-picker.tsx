import { CheckIcon, ChevronDownIcon, FolderPlusIcon, PinIcon } from 'lucide-react'
import { useState } from 'react'

import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { projectItemValue } from '@/features/sidebar/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ActiveLocation } from '@/features/workspace/types'
import { paletteProjects, pickProjectFolder, useScratchLocation } from '@/features/workspace/utils'

const NO_PROJECT_ITEM = 'no project scratch folder'

export const ProjectPicker = ({ location }: { location: ActiveLocation | null }) => {
  const projects = useWorkspace((state) => state.projects)
  const setActiveProjectKey = useWorkspace((state) => state.setActiveProjectKey)
  const scratchPath = useScratchLocation()

  const [isOpen, setIsOpen] = useState(false)

  const handleChoose = (key: string) => {
    setActiveProjectKey(key)
    setIsOpen(false)
  }

  const handleAddProject = async () => {
    setIsOpen(false)
    const project = await pickProjectFolder()
    if (project) setActiveProjectKey(project.id)
  }

  const isScratch = location !== null && location.project === null
  const current = location?.project ? projectItemValue(location.project) : isScratch ? NO_PROJECT_ITEM : undefined
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Project: ${location?.name ?? 'none'}. Change project`}
          className="focus-ring flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-foreground hover:bg-sidebar-accent aria-expanded:bg-sidebar-accent"
        >
          <ProjectAvatar project={location?.project ?? null} size="md" />
          <span className="truncate font-medium" title={location?.root}>
            {location?.name ?? 'Choose a project'}
          </span>
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command defaultValue={current}>
          <CommandInput placeholder="Switch project…" />
          <CommandList className="max-h-80">
            <CommandEmpty>No project matches.</CommandEmpty>
            {projects.length > 0 ? (
              <CommandGroup heading="Projects">
                {paletteProjects(projects).map((project) => (
                  <CommandItem
                    key={project.id}
                    value={projectItemValue(project)}
                    title={project.path}
                    onSelect={() => handleChoose(project.id)}
                    className="gap-2"
                  >
                    <ProjectAvatar project={project} size="sm" />
                    <span className="min-w-0 flex-1 truncate">{project.name}</span>
                    {project.pinned ? (
                      <PinIcon role="img" aria-label="Pinned" className="size-3 fill-current text-muted-foreground" />
                    ) : null}
                    {location?.key === project.id ? <CheckIcon className="size-3.5" /> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            <CommandGroup forceMount>
              <CommandItem
                value={NO_PROJECT_ITEM}
                disabled={scratchPath === null}
                title={scratchPath ?? 'Start a session without a project first'}
                onSelect={() => scratchPath && handleChoose(scratchPath)}
                className="gap-2"
              >
                <ProjectAvatar project={null} size="sm" />
                <span className="min-w-0 flex-1 truncate">No project</span>
                {isScratch ? <CheckIcon className="size-3.5" /> : null}
              </CommandItem>
              <CommandItem value="add project folder" onSelect={() => void handleAddProject()} className="gap-2">
                <FolderPlusIcon className="text-muted-foreground" />
                Add project…
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
