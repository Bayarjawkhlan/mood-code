import { Trans } from '@lingui/react/macro'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects, paletteProjects } from '@/features/workspace/utils'
import { NEW_THREAD_PROJECT } from '../constants'
import { useSettings } from '../store'

type NewThreadProjectSelectProps = { id: string; describedBy: string }

export const NewThreadProjectSelect = ({ id, describedBy }: NewThreadProjectSelectProps) => {
  const value = useSettings((state) => state.newThreadProject)
  const update = useSettings((state) => state.update)
  const projects = useWorkspace((state) => state.projects)

  const ordered = paletteProjects(localProjects(projects))
  const isKnown = value === NEW_THREAD_PROJECT.none || ordered.some((project) => project.id === value)
  return (
    <Select
      value={isKnown ? value : NEW_THREAD_PROJECT.active}
      onValueChange={(next) => update({ newThreadProject: next })}
    >
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-52 text-[13px]'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position='popper' align='end' className='max-h-80'>
        <SelectGroup>
          <SelectItem value={NEW_THREAD_PROJECT.active} className='text-[13px]'>
            <Trans>Active project</Trans>
          </SelectItem>
          <SelectItem value={NEW_THREAD_PROJECT.none} className='text-[13px]'>
            <Trans>No project</Trans>
          </SelectItem>
        </SelectGroup>
        {ordered.length > 0 ? (
          <>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>
                <Trans>Projects</Trans>
              </SelectLabel>
              {ordered.map((project) => (
                <SelectItem key={project.id} value={project.id} className='text-[13px]'>
                  <ProjectAvatar project={project} size='sm' />
                  {project.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </>
        ) : null}
      </SelectContent>
    </Select>
  )
}
