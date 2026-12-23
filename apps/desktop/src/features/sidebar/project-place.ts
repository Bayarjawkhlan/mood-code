import type { PointerEvent } from 'react'
import { useSettings } from '@/features/settings/store'
import { isHidden } from '@/features/workspace/hidden'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { trackPointerDrag } from '@/lib/drop-zones'
import { projectUsedAt } from './groups'
import { DEFAULT_RAIL_ORDER, isPinned, neighbourOf, orderProjects, placeBeside } from './order'
import { useRail } from './store'
import type { ProjectMark } from './store'

// Every project, also the hidden ones, so they come back where they were.
const orderedNow = () => {
  const { projects, threads } = useWorkspace.getState()
  const { projectOrder } = useSettings.getState()
  const { projectsByHand } = useRail.getState()
  return orderProjects(projects, { ...DEFAULT_RAIL_ORDER, projects: projectOrder, projectsByHand }, (project) =>
    projectUsedAt(threads, project.id)
  )
}

const place = (id: string, over: ProjectMark) => {
  const ids = orderedNow().map((project) => project.id)
  useRail.getState().placeProjects(placeBeside(ids, id, over.id, over.side))
  useSettings.getState().update({ projectOrder: 'hand' })
}

const isWholeListShown = () => {
  const { projectFilter, search } = useWorkspace.getState()
  return projectFilter === null && search.trim() === ''
}

export const projectNeighbour = (id: string, step: -1 | 1) =>
  isWholeListShown()
    ? neighbourOf(
        orderedNow().filter((project) => !isHidden(project) && project.archived !== true),
        id,
        step
      )
    : null

export const stepProject = (id: string, step: -1 | 1) => {
  const neighbour = projectNeighbour(id, step)
  if (neighbour) place(id, { id: neighbour.id, side: step === 1 ? 'after' : 'before' })
}

// The browser sends a click after the drop; it must not fold the project.
let justDragged = false

export const isAfterProjectDrag = () => justDragged

// Dragging changes any order into the owner's own, starting from what shows.
export const startProjectDrag = (event: PointerEvent, project: Project) => {
  if (event.button !== 0 || !isWholeListShown()) return
  const { markProject } = useRail.getState()
  let target: ProjectMark | null = null
  trackPointerDrag(event, {
    onMove: ({ clientX, clientY }) => {
      const element = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-project-key]')
      const over = useWorkspace.getState().projects.find((other) => other.id === element?.dataset.projectKey)
      if (!element || !over || over.id === project.id || isPinned(over) !== isPinned(project)) target = null
      else {
        const box = element.getBoundingClientRect()
        target = { id: over.id, side: clientY < box.top + box.height / 2 ? 'before' : 'after' }
      }
      markProject(target)
    },
    onDrop: () => {
      markProject(null)
      justDragged = true
      setTimeout(() => {
        justDragged = false
      })
      if (target) place(project.id, target)
    },
    onCancel: () => markProject(null)
  })
}
