import type { PointerEvent } from 'react'
import { useSettings } from '@/features/settings/store'
import { isHidden } from '@/features/workspace/hidden'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { projectUsedAt } from './groups'
import { DEFAULT_RAIL_ORDER, isPinned, neighbourOf, orderProjects, placeBeside } from './order'
import { startPlaceDrag } from './place-drag'
import { useRail } from './store'
import type { DropMark } from './store'

// Every project, also the hidden ones, so they come back where they were.
const orderedNow = () => {
  const { projects, threads } = useWorkspace.getState()
  const { projectOrder } = useSettings.getState()
  const { projectsByHand } = useRail.getState()
  return orderProjects(projects, { ...DEFAULT_RAIL_ORDER, projects: projectOrder, projectsByHand }, (project) =>
    projectUsedAt(threads, project.id)
  )
}

const place = (id: string, over: DropMark) => {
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

// Dragging changes any order into the owner's own, starting from what shows.
export const startProjectDrag = (event: PointerEvent, project: Project) => {
  if (!isWholeListShown()) return
  startPlaceDrag(event, {
    id: project.id,
    attribute: 'data-project-key',
    canLandOn: (id) => {
      const over = useWorkspace.getState().projects.find((other) => other.id === id)
      return over !== undefined && isPinned(over) === isPinned(project)
    },
    onMark: useRail.getState().markProject,
    onPlace: (over) => place(project.id, over)
  })
}
