import type { ProjectOrder, ThreadOrder } from '@/features/settings/types'
import { listOrderAt } from '@/features/workspace/order'
import type { Project, Thread } from '@/features/workspace/types'

export type RailOrder = {
  projects: ProjectOrder
  projectsByHand: ReadonlyArray<string>
  threads: ThreadOrder
  // Threads with an open approval or question.
  waiting: ReadonlySet<string>
}

export const DEFAULT_RAIL_ORDER: RailOrder = {
  projects: 'added',
  projectsByHand: [],
  threads: 'activity',
  waiting: new Set()
}

const isRemote = (project: Project) => project.environmentId !== undefined

export const isPinned = (project: Project) => !isRemote(project) && project.pinned === true

const compareProjects = (order: RailOrder, usedAt: (project: Project) => number) => (a: Project, b: Project) => {
  switch (order.projects) {
    case 'added':
      return Number(isRemote(a)) - Number(isRemote(b))
    case 'name':
      return a.name.localeCompare(b.name)
    case 'recent':
      return usedAt(b) - usedAt(a)
    case 'hand': {
      // A project added since then goes last, as a new one always did.
      const place = (project: Project) => {
        const index = order.projectsByHand.indexOf(project.id)
        return index === -1 ? order.projectsByHand.length : index
      }
      return place(a) - place(b)
    }
  }
}

export const orderProjects = (
  projects: ReadonlyArray<Project>,
  order: RailOrder,
  usedAt: (project: Project) => number
) => {
  const compare = compareProjects(order, usedAt)
  return projects.toSorted((a, b) => Number(isPinned(b)) - Number(isPinned(a)) || compare(a, b))
}

// Where `id` goes when it is dropped beside `overId`.
export const placeBeside = (
  ids: ReadonlyArray<string>,
  id: string,
  overId: string,
  side: 'before' | 'after'
): Array<string> => {
  const rest = ids.filter((other) => other !== id)
  rest.splice(rest.indexOf(overId) + (side === 'after' ? 1 : 0), 0, id)
  return rest
}

// The project `id` would swap with; null at the end of its part, as pinned projects stay first.
export const neighbourOf = (projects: ReadonlyArray<Project>, id: string, step: -1 | 1): Project | null => {
  const index = projects.findIndex((project) => project.id === id)
  const project = projects[index]
  const neighbour = projects[index + step]
  return project && neighbour && isPinned(project) === isPinned(neighbour) ? neighbour : null
}

const URGENCY = { waiting: 0, working: 1, rest: 2 } as const

// A parent counts as its most urgent sub-thread, because the whole tree moves with it.
const urgencies = (threads: ReadonlyArray<Thread>, waiting: ReadonlySet<string>) => {
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  const urgency = new Map<string, number>()
  for (const thread of threads) {
    const own = waiting.has(thread.id)
      ? URGENCY.waiting
      : thread.turnStartedAt === null
        ? URGENCY.rest
        : URGENCY.working
    const seen = new Set<string>()
    for (let current: Thread | undefined = thread; current && !seen.has(current.id);) {
      seen.add(current.id)
      urgency.set(current.id, Math.min(urgency.get(current.id) ?? URGENCY.rest, own))
      current = current.parent ? byId.get(current.parent.threadId) : undefined
    }
  }
  return urgency
}

export const orderThreads = (threads: ReadonlyArray<Thread>, order: RailOrder) => {
  if (order.threads === 'created') return threads.toSorted((a, b) => b.createdAt - a.createdAt)
  if (order.threads === 'activity') return threads.toSorted((a, b) => listOrderAt(b) - listOrderAt(a))
  const urgency = urgencies(threads, order.waiting)
  const rank = (thread: Thread) => urgency.get(thread.id) ?? URGENCY.rest
  return threads.toSorted((a, b) => rank(a) - rank(b) || listOrderAt(b) - listOrderAt(a))
}
