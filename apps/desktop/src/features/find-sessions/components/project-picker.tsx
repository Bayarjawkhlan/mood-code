import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { NO_PROJECT } from '@/features/workspace/constants'
import type { Project } from '@/features/workspace/types'
import { CheckIcon, FolderPlusIcon } from 'lucide-react'
import type { ProjectPick } from '../types'

type ProjectPickerProps = {
  projects: ReadonlyArray<Project>
  current: Project | null
  addFolder: string | null
  onPick: (pick: ProjectPick) => void
  onAdd: (folder: string) => void
  children: ReactNode
}

export const ProjectPicker = ({ projects, current, addFolder, onPick, onAdd, children }: ProjectPickerProps) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
    <DropdownMenuContent align='end' className='max-h-80 w-60'>
      <DropdownMenuLabel className='label'>
        <Trans>Project</Trans>
      </DropdownMenuLabel>
      {projects.map((project) => (
        <DropdownMenuItem key={project.id} onSelect={() => onPick(project.id)}>
          <ProjectAvatar project={project} size='sm' />
          <span className='min-w-0 flex-1 truncate'>{project.name}</span>
          {current?.id === project.id ? <CheckIcon className='size-3.5' /> : null}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => onPick(NO_PROJECT)}>
        <span className='min-w-0 flex-1'>
          <Trans>No project</Trans>
        </span>
        {current === null ? <CheckIcon className='size-3.5' /> : null}
      </DropdownMenuItem>
      {addFolder === null ? null : (
        <DropdownMenuItem onSelect={() => onAdd(addFolder)}>
          <FolderPlusIcon />
          <Trans>Add project…</Trans>
        </DropdownMenuItem>
      )}
    </DropdownMenuContent>
  </DropdownMenu>
)
