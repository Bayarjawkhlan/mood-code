import { useEffect, useState } from 'react'
import { remoteProjectGroups } from '@/features/environments/utils'
import { isRunning, threadRootIn } from '@/features/threads/utils'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectChoice, Thread } from '@/features/workspace/types'
import { findProject, localProjects, paletteProjects, useDefaultThreadProject } from '@/features/workspace/utils'
import { repositoryRoot, switchesWith, uncommittedCount } from '@/features/worktrees/folder-branch'
import type { SwitchBlock } from '@/features/worktrees/types'
import { ipc } from '@/lib/ipc'
import type { Environment, GitBranches } from '@/lib/ipc'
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
export const useSwitchBlock = (
  root: string | null,
  branch: string | null,
  branches: GitBranches | null,
  check: number
): SwitchBlock | null => {
  const hasRunning = useWorkspace(({ projects, threads }) =>
    threads.some((thread) => {
      if (branch === null || branches === null || !isRunning(thread)) return false
      const folder = threadRootIn(projects, thread)
      return folder !== null && (folder === root || switchesWith(folder, branches))
    })
  )
  const repository = branch === null || branches === null ? null : repositoryRoot(branches)
  const [changes, setChanges] = useState<{ repository: string; count: number } | null>(null)

  useEffect(() => {
    if (repository === null) return
    let isCurrent = true
    const read = () =>
      void ipc
        .gitStatus(repository)
        .then((status) => {
          if (isCurrent) setChanges({ repository, count: uncommittedCount(status) })
        })
        .catch((error: unknown) => console.error('Could not read the project folder', error))
    read()
    window.addEventListener('focus', read)
    return () => {
      isCurrent = false
      window.removeEventListener('focus', read)
    }
  }, [repository, check])

  if (branch === null) return null
  if (repository === null) return { kind: 'noBranch' }
  if (hasRunning) return { kind: 'running' }
  return changes?.repository === repository && changes.count > 0 ? { kind: 'changes', count: changes.count } : null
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
