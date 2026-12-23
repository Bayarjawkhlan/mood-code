import type { Project } from '@/features/workspace/types'
import { useMemory } from './store'

export const useSoulState = (project: Project) => ({
  isOn: useMemory(
    (state) => state.enabled && !state.disabledProjects.includes(project.id) && project.environmentId === undefined
  ),
  isDrafting: useMemory((state) => state.draftingSouls.includes(project.id))
})
