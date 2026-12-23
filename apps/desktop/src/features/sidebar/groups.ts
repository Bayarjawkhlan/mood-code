import { NO_PROJECT } from '@/features/workspace/constants'
import { isHidden } from '@/features/workspace/hidden'
import { listOrderAt, threadBucket } from '@/features/workspace/order'
import type { Project, ProjectChoice, Thread, ThreadBucket } from '@/features/workspace/types'
import { DEFAULT_RAIL_ORDER, orderProjects, orderThreads } from './order'
import type { RailOrder } from './order'

type Buckets = Record<Exclude<ThreadBucket, 'archived'>, Array<Thread>>

export type RailGroup = Buckets & { key: string; project: Project | null }

const isListed = (thread: Thread) =>
  thread.schedule === undefined && thread.helper === undefined && thread.bot === undefined && thread.archivedAt === null

const pinnedFirst = (threads: Array<Thread>) => {
  const pinned = threads.filter((thread) => thread.pinnedAt !== null)
  if (pinned.length === 0) return threads
  pinned.sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0))
  return [...pinned, ...threads.filter((thread) => thread.pinnedAt === null)]
}

const bucketsByProject = (threads: ReadonlyArray<Thread>, now: number, order: RailOrder) => {
  const byProject = new Map<string, Buckets>()
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  for (const thread of orderThreads(threads.filter(isListed), order)) {
    // A thread that answers a question has no project of its own and stands under the one that asked.
    const home = (thread.asks && thread.parent && byId.get(thread.parent.threadId)) ?? thread
    const key = home.projectId ?? NO_PROJECT
    const buckets = byProject.get(key) ?? { active: [], snoozed: [], settled: [] }
    const bucket = threadBucket(thread, now)
    if (bucket !== 'archived') buckets[bucket].push(thread)
    byProject.set(key, buckets)
  }
  return byProject
}

const matching = (buckets: Buckets, query: string): Buckets => {
  const matches = (thread: Thread) => thread.title.toLowerCase().includes(query)
  return {
    active: buckets.active.filter(matches),
    snoozed: buckets.snoozed.filter(matches),
    settled: buckets.settled.filter(matches)
  }
}

const latestOf = (threads: ReadonlyArray<Thread>) =>
  threads.reduce((latest, thread) => Math.max(latest, listOrderAt(thread)), 0)

export const projectUsedAt = (threads: ReadonlyArray<Thread>, projectId: string) =>
  latestOf(threads.filter((thread) => thread.projectId === projectId && isListed(thread)))

const hasRows = (buckets: Buckets) => buckets.active.length + buckets.snoozed.length + buckets.settled.length > 0

// Hidden projects are left out unless the filter picks one or a search finds it.
export const railGroups = (
  threads: ReadonlyArray<Thread>,
  projects: ReadonlyArray<Project>,
  filter: ProjectChoice | null,
  search: string,
  now: number,
  order: RailOrder = DEFAULT_RAIL_ORDER
): Array<RailGroup> => {
  const query = search.trim().toLowerCase()
  const byProject = bucketsByProject(threads, now, order)
  const groupOf = (project: Project | null): RailGroup | null => {
    const key = project?.id ?? NO_PROJECT
    const all = byProject.get(key) ?? { active: [], snoozed: [], settled: [] }
    const nameMatches = project !== null && query !== '' && project.name.toLowerCase().includes(query)
    const shown = query === '' || nameMatches ? all : matching(all, query)
    if (!nameMatches && !hasRows(shown) && (project === null || query !== '')) return null
    return { key, project, ...shown, active: pinnedFirst(shown.active) }
  }
  const listed = projects.filter(
    (project) =>
      project.archived !== true && (filter === null ? query !== '' || !isHidden(project) : filter === project.id)
  )
  const ordered = orderProjects(listed, order, (project) => {
    const buckets = byProject.get(project.id)
    return buckets ? latestOf([...buckets.active, ...buckets.snoozed, ...buckets.settled]) : 0
  })
  const groups = ordered.map(groupOf)
  if (filter === null || filter === NO_PROJECT) groups.push(groupOf(null))
  return groups.filter((group) => group !== null)
}

const sameList = (a: ReadonlyArray<Thread>, b: ReadonlyArray<Thread>) =>
  a.length === b.length && a.every((thread, index) => thread === b[index])

const sameGroup = (a: RailGroup, b: RailGroup) =>
  a.project === b.project &&
  sameList(a.active, b.active) &&
  sameList(a.snoozed, b.snoozed) &&
  sameList(a.settled, b.settled)

// Every reply token changes `threads`; handing back the groups it did not touch lets their rows skip the render.
export const createGroupReuse = () => {
  let previous = new Map<string, RailGroup>()
  return (groups: Array<RailGroup>) => {
    const next = groups.map((group) => {
      const before = previous.get(group.key)
      return before && sameGroup(before, group) ? before : group
    })
    previous = new Map(next.map((group) => [group.key, group]))
    return next
  }
}
