import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectId } from '@/features/workspace/types'
import { pickLocalProjectFolder } from '@/features/workspace/utils'
import { CheckIcon, PlusIcon } from 'lucide-react'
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

  const usable = jobProjects(projects)

  const handleAdd = async () => {
    setIsOpen(false)
    const added = await pickLocalProjectFolder()
    if (added) onChange(added.id)
  }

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
            <CommandEmpty>{usable.length === 0 ? t`No project yet` : t`No project with that name`}</CommandEmpty>
            {all ? (
              <CommandItem value={all.label} onSelect={() => pick(all.onSelect)} className='text-[13px]'>
                <span className='min-w-0 flex-1 truncate'>{all.label}</span>
                {value === null ? <CheckIcon className='size-3.5' /> : null}
              </CommandItem>
            ) : null}
            {usable.map((project) => (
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
        {usable.length === 0 ? (
          <button
            type='button'
            onClick={() => void handleAdd()}
            className='flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-[13px] text-foreground focus-ring hover:bg-raise'
          >
            <PlusIcon className='size-3.5' />
            <Trans>Add project…</Trans>
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
