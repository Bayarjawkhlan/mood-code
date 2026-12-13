import { remoteProjectGroups } from '@/features/environments/utils'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectChoice, Thread } from '@/features/workspace/types'
import { findProject, localProjects, paletteProjects, useDefaultThreadProject } from '@/features/workspace/utils'
import type { Environment } from '@/lib/ipc'
import { matchesQuery } from './choices'
import { useNewThread } from './store'

export type ProjectGroup =
  | { kind: 'pinned' | 'others'; key: string; projects: Array<Project> }
  | { kind: 'remote'; key: string; environment: Environment; projects: Array<Project> }

// A project removed or archived while the dialog is open falls back to the default one.
export const useNewThreadProject = (): Project | null => {
  const defaultProject = useDefaultThreadProject()
  const picked = useNewThread((state) => state.project)
  const filter = useWorkspace((state) => state.projectFilter)
  const choice = picked ?? filter
  const chosen = useWorkspace((state) => findProject(state.projects, choice))
  if (choice === NO_PROJECT) return null
  return chosen && chosen.archived !== true ? chosen : defaultProject
}

export const projectGroups = (
  projects: Array<Project>,
  environments: ReadonlyArray<Environment>,
  query: string
): Array<ProjectGroup> => {
  const ordered = paletteProjects(localProjects(projects)).filter((project) => matchesQuery(project, query))
  const remote = remoteProjectGroups(projects, environments).map(({ environment, projects: group }): ProjectGroup => ({
    kind: 'remote',
    key: environment.id,
    environment,
    projects: group.filter((project) => matchesQuery(project, query))
  }))
  return [
    { kind: 'pinned' as const, key: 'pinned', projects: ordered.filter((project) => project.pinned) },
    { kind: 'others' as const, key: 'others', projects: ordered.filter((project) => !project.pinned) },
    ...remote
  ].filter((group) => group.projects.length > 0)
}

export const groupChoices = (groups: Array<ProjectGroup>): Array<ProjectChoice> => [
  ...groups.flatMap((group) => group.projects.map((project) => project.id)),
  NO_PROJECT
]

export const threadCounts = (threads: Array<Thread>) => {
  const counts: Record<string, number> = {}
  for (const thread of threads) {
    if (thread.projectId === null || thread.archivedAt !== null || thread.schedule || thread.bot) continue
    counts[thread.projectId] = (counts[thread.projectId] ?? 0) + 1
  }
  return counts
}

export const lastUsedProjectId = (projects: Array<Project>) =>
  projects.reduce<Project | null>(
    (best, project) => ((project.lastUsedAt ?? 0) > (best?.lastUsedAt ?? 0) ? project : best),
    null
  )?.id ?? null
