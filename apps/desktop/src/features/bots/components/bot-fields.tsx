import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { PlusIcon, XIcon } from 'lucide-react'

type BotFieldProps = { label: string; htmlFor?: string; hint?: ReactNode; children: ReactNode }

export const BotField = ({ label, htmlFor, hint, children }: BotFieldProps) => (
  <div className='grid grid-cols-1 gap-x-4 gap-y-1 border-t border-line py-3 @min-[34rem]:grid-cols-[8.5rem_minmax(0,1fr)]'>
    <label htmlFor={htmlFor} className='pt-1.5 text-[13px] text-fg2'>
      {label}
    </label>
    <div className='flex min-w-0 flex-col gap-1.5'>
      {children}
      {hint ? <p className='text-[12px] text-muted-foreground'>{hint}</p> : null}
    </div>
  </div>
)

type BotProjectsProps = { ids: ReadonlyArray<string>; onChange: (ids: Array<string>) => void }

export const BotProjects = ({ ids, onChange }: BotProjectsProps) => {
  const { t } = useLingui()
  const projects = useWorkspace((state) => state.projects)

  const usable = localProjects(projects).filter((project) => project.archived !== true)
  const picked = usable.filter((project) => ids.includes(project.id))
  const addable = usable.filter((project) => !ids.includes(project.id))
  return (
    <div className='flex flex-wrap items-center gap-1.5'>
      {picked.map((project) => (
        <span
          key={project.id}
          className='flex h-7 items-center gap-1.5 rounded-[3px] border border-line pr-1 pl-2 text-[13px]'
        >
          <ProjectAvatar project={project} size='sm' />
          {project.name}
          <button
            type='button'
            aria-label={t`Remove ${project.name}`}
            onClick={() => onChange(ids.filter((id) => id !== project.id))}
            className='icon-action'
          >
            <XIcon />
          </button>
        </span>
      ))}
      {addable.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type='button' variant='ghost' size='sm'>
              <PlusIcon data-icon='inline-start' />
              <Trans>Add</Trans>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align='start' className='max-h-72'>
            <DropdownMenuGroup>
              {addable.map((project) => (
                <DropdownMenuItem key={project.id} onSelect={() => onChange([...ids, project.id])}>
                  <ProjectAvatar project={project} size='sm' />
                  {project.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : picked.length === 0 ? (
        <span className='text-[13px] text-muted-foreground'>
          <Trans>Add a project in the sidebar first.</Trans>
        </span>
      ) : null}
    </div>
  )
}
