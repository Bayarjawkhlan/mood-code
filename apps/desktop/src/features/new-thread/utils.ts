import { useEffect, useState } from 'react'
import { remoteProjectGroups } from '@/features/environments/utils'
import { useIsFolderBusy } from '@/features/threads/utils'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectChoice, Thread } from '@/features/workspace/types'
import { findProject, localProjects, paletteProjects, useDefaultThreadProject } from '@/features/workspace/utils'
import { uncommittedCount } from '@/features/worktrees/folder-branch'
import type { SwitchBlock } from '@/features/worktrees/types'
import { ipc } from '@/lib/ipc'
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

// What keeps the project folder from switching to `branch`; null while nothing does, or no switch is asked for.
export const useSwitchBlock = (root: string | null, branch: string | null): SwitchBlock | null => {
  const isRunning = useIsFolderBusy(root)
  const [count, setCount] = useState(0)

  useEffect(() => {
    if (root === null || branch === null) return
    let isCurrent = true
    const read = () =>
      void ipc
        .gitStatus(root)
        .then((status) => {
          if (isCurrent) setCount(uncommittedCount(status))
        })
        .catch((error: unknown) => console.error('Could not read the project folder', error))
    read()
    window.addEventListener('focus', read)
    return () => {
      isCurrent = false
      window.removeEventListener('focus', read)
    }
  }, [root, branch])

  if (branch === null) return null
  if (isRunning) return { kind: 'running' }
  return count > 0 ? { kind: 'changes', count } : null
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
