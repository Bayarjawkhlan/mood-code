import { useMemo } from 'react'
import { linearRef } from '@/features/issues/linear'
import type { ProjectId } from '@/features/workspace/types'
import type { LinearTeam } from '@/lib/ipc'
import { useJobs } from './store'
import type { Job, JobSource } from './types'

const linearId = (id: string) => `linear:id:${id}`

// The end of a Linear link changes with the title, so its workspace and key stand for it.
const linearKey = (url: string) => {
  const ref = linearRef(url)
  return ref === null ? url : `linear:${ref.workspace}/${ref.key}`
}

const boardIdOf = (source: JobSource | null) => {
  switch (source?.kind) {
    case 'issue':
      return source.url
    case 'task':
      return source.id === undefined ? linearKey(source.url) : linearId(source.id)
    default:
      return null
  }
}

export const issuesOnBoard = (jobs: ReadonlyArray<Pick<Job, 'source' | 'phase'>>): ReadonlySet<string> =>
  new Set(
    jobs.flatMap(({ source, phase }) => {
      const id = phase.kind === 'finished' ? null : boardIdOf(source)
      return id === null ? [] : [id]
    })
  )

// A job from before the id was kept is known by its key.
export const isLinearOnBoard = (onBoard: ReadonlySet<string>, { id, url }: { id?: string; url: string }) =>
  (id !== undefined && onBoard.has(linearId(id))) || onBoard.has(linearKey(url))

export const useIssuesOnBoard = () => {
  const jobs = useJobs((state) => state.jobs)
  return useMemo(() => issuesOnBoard(jobs), [jobs])
}

// What was picked in an earlier search is no longer listed and goes first, in the order it was picked.
export const inShownOrder = <T>(picked: ReadonlyArray<T>, shown: ReadonlyArray<T>): Array<T> => {
  const isPicked = new Set(picked)
  const isShown = new Set(shown)
  return [...picked.filter((id) => !isShown.has(id)), ...shown.filter((id) => isPicked.has(id))]
}

type TeamProjects = Readonly<Record<string, ProjectId>>

export const projectOfTeam = (teamProjects: TeamProjects, teamId: string) => teamProjects[teamId] ?? null

// Asked once, when the teams come. Following `teamProjects` would switch the team whenever a project is chosen.
export const firstTeam = (
  teams: ReadonlyArray<LinearTeam>,
  teamProjects: TeamProjects,
  projectId: ProjectId | null
): LinearTeam | null =>
  (projectId === null ? undefined : teams.find((team) => teamProjects[team.id] === projectId)) ?? teams[0] ?? null
