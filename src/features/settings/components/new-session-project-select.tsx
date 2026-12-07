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
import { paletteProjects } from '@/features/workspace/utils'

import { NEW_SESSION_PROJECT } from '../constants'
import { useSettings } from '../store'

type NewSessionProjectSelectProps = { id: string; describedBy: string }

export const NewSessionProjectSelect = ({ id, describedBy }: NewSessionProjectSelectProps) => {
  const value = useSettings((state) => state.newSessionProject)
  const update = useSettings((state) => state.update)
  const projects = useWorkspace((state) => state.projects)

  const ordered = paletteProjects(projects)
  const isKnown = value === NEW_SESSION_PROJECT.none || ordered.some((project) => project.id === value)
  return (
    <Select
      value={isKnown ? value : NEW_SESSION_PROJECT.active}
      onValueChange={(next) => update({ newSessionProject: next })}
    >
      <SelectTrigger id={id} aria-describedby={describedBy} className="w-52 text-[13px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="end" className="max-h-80">
        <SelectGroup>
          <SelectItem value={NEW_SESSION_PROJECT.active} className="text-[13px]">
            Active project
          </SelectItem>
          <SelectItem value={NEW_SESSION_PROJECT.none} className="text-[13px]">
            No project
          </SelectItem>
        </SelectGroup>
        {ordered.length > 0 ? (
          <>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>Projects</SelectLabel>
              {ordered.map((project) => (
                <SelectItem key={project.id} value={project.id} className="text-[13px]">
                  <ProjectAvatar project={project} size="sm" />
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
