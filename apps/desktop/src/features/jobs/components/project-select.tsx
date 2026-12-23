import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectId } from '@/features/workspace/types'
import { CheckIcon } from 'lucide-react'
import { jobProjects } from '../utils'

type ProjectSelectProps = {
  value: ProjectId | null
  disabled?: boolean
  onChange: (projectId: ProjectId) => void
  // Given where "every project" is a choice too, as in a filter.
  all?: { label: string; onSelect: () => void }
  trigger: ReactElement
}

export const ProjectSelect = ({ value, disabled, onChange, all, trigger }: ProjectSelectProps) => {
  const { t } = useLingui()
  const projects = useWorkspace((state) => state.projects)

  const [isOpen, setIsOpen] = useState(false)

  const pick = (choose: () => void) => {
    setIsOpen(false)
    choose()
  }

  return (
    <Popover open={isOpen && !disabled} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align='start' className='w-60 p-0'>
        <Command>
          <CommandInput placeholder={t`Find a project`} />
          <CommandList className='max-h-64 p-1'>
            <CommandEmpty>{t`No project with that name`}</CommandEmpty>
            {all ? (
              <CommandItem value={all.label} onSelect={() => pick(all.onSelect)} className='text-[13px]'>
                <span className='min-w-0 flex-1 truncate'>{all.label}</span>
                {value === null ? <CheckIcon className='size-3.5' /> : null}
              </CommandItem>
            ) : null}
            {jobProjects(projects).map((project) => (
              <CommandItem
                key={project.id}
                value={`${project.name} ${project.id}`}
                onSelect={() => pick(() => onChange(project.id))}
                className='text-[13px]'
              >
                <ProjectAvatar project={project} size='sm' />
                <span className='min-w-0 flex-1 truncate'>{project.name}</span>
                {project.id === value ? <CheckIcon className='size-3.5' /> : null}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
