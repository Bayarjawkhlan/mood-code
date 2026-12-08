import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useEnvironments } from '@/features/environments/store'
import { isConnected, remoteProjectGroups } from '@/features/environments/utils'
import { projectItemValue } from '@/features/sidebar/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ActiveLocation } from '@/features/workspace/types'
import { localProjects, paletteProjects, pickProjectFolder, useScratchLocation } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { CheckIcon, ChevronDownIcon, FolderPlusIcon, PinIcon } from 'lucide-react'

const NO_PROJECT_ITEM = 'no project scratch folder'

export const ProjectPicker = ({ location }: { location: ActiveLocation | null }) => {
  const { t } = useLingui()
  const projects = useWorkspace((state) => state.projects)
  const setActiveProjectKey = useWorkspace((state) => state.setActiveProjectKey)
  const scratchPath = useScratchLocation()
  const environments = useEnvironments((state) => state.environments)

  const [isOpen, setIsOpen] = useState(false)

  const projectName = location?.name ?? t`none`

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
          type='button'
          aria-label={t`Project: ${projectName}. Change project`}
          className='flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-foreground focus-ring hover:bg-sidebar-accent aria-expanded:bg-sidebar-accent'
        >
          <ProjectAvatar project={location?.project ?? null} size='md' />
          <span className='truncate font-medium' title={location?.project?.remotePath ?? location?.root}>
            {location?.name ?? t`Choose a project`}
          </span>
          <ChevronDownIcon className='size-3.5 shrink-0 text-muted-foreground' />
        </button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-72 p-0'>
        <Command defaultValue={current}>
          <CommandInput placeholder={t`Switch project…`} />
          <CommandList className='max-h-80'>
            <CommandEmpty>
              <Trans>No project matches.</Trans>
            </CommandEmpty>
            {projects.length > 0 ? (
              <CommandGroup heading={t`Projects`}>
                {paletteProjects(localProjects(projects)).map((project) => (
                  <CommandItem
                    key={project.id}
                    value={projectItemValue(project)}
                    title={project.remotePath ?? project.path}
                    onSelect={() => handleChoose(project.id)}
                    className='gap-2'
                  >
                    <ProjectAvatar project={project} size='sm' />
                    <span className='min-w-0 flex-1 truncate'>{project.name}</span>
                    {project.pinned ? (
                      <PinIcon
                        role='img'
                        aria-label={t`Pinned`}
                        className='size-3 fill-current text-muted-foreground'
                      />
                    ) : null}
                    {location?.key === project.id ? <CheckIcon className='size-3.5' /> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {remoteProjectGroups(projects, environments).map(({ environment, projects: group }) => (
              <CommandGroup key={environment.id} heading={environment.name}>
                {group.map((project) => (
                  <CommandItem
                    key={project.id}
                    value={`${projectItemValue(project)} ${environment.name}`}
                    title={project.remotePath ?? project.path}
                    onSelect={() => handleChoose(project.id)}
                    className={cn('gap-2', !isConnected(environment.status) && 'opacity-60')}
                  >
                    <ProjectAvatar project={project} size='sm' />
                    <span className='min-w-0 flex-1 truncate'>{project.name}</span>
                    {location?.key === project.id ? <CheckIcon className='size-3.5' /> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
            <CommandGroup forceMount>
              <CommandItem
                value={NO_PROJECT_ITEM}
                keywords={[t`No project`]}
                disabled={scratchPath === null}
                title={scratchPath ?? t`Start a thread without a project first`}
                onSelect={() => scratchPath && handleChoose(scratchPath)}
                className='gap-2'
              >
                <ProjectAvatar project={null} size='sm' />
                <span className='min-w-0 flex-1 truncate'>
                  <Trans>No project</Trans>
                </span>
                {isScratch ? <CheckIcon className='size-3.5' /> : null}
              </CommandItem>
              <CommandItem
                value='add project folder'
                keywords={[t`Add project…`]}
                onSelect={() => void handleAddProject()}
                className='gap-2'
              >
                <FolderPlusIcon className='text-muted-foreground' />
                <Trans>Add project…</Trans>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
