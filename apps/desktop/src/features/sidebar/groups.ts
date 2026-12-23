import { nestSubThreads } from '@/features/orchestration/views'
import { NO_PROJECT } from '@/features/workspace/constants'
import { isHidden } from '@/features/workspace/hidden'
import { listOrderAt, threadBucket } from '@/features/workspace/order'
import type { Project, ProjectChoice, Thread, ThreadBucket } from '@/features/workspace/types'
import { orderProjects, orderThreads } from './order'
import type { RailOrder } from './order'
import { orderPins, threadPinKey, worktreePinKey } from './pins'
import type { PinOrder, WorktreePin } from './pins'
import { HOME, branchKey, checkoutOf, madeWorktrees } from './tree'
import type { BranchNode, ThreadRow } from './tree'

type Buckets = Record<Exclude<ThreadBucket, 'archived'>, Array<Thread>>

export type RailGroup = { key: string; project: Project | null; active: Array<Thread>; snoozed: Array<Thread> }

// The first row of a pinned thread is the thread itself; its sub-threads follow.
export type PinnedEntry = { key: string; pinnedAt: number } & (
  | { kind: 'thread'; rows: Array<ThreadRow> }
  | { kind: 'worktree'; project: Project; node: BranchNode }
)

type Pinning = { worktrees: ReadonlyArray<WorktreePin>; order: PinOrder }

type RailLists = { groups: Array<RailGroup>; pinned: Array<PinnedEntry> }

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

const latestOf = (threads: ReadonlyArray<Thread>) =>
  threads.reduce((latest, thread) => Math.max(latest, listOrderAt(thread)), 0)

export const projectUsedAt = (threads: ReadonlyArray<Thread>, projectId: string) =>
  latestOf(threads.filter((thread) => thread.projectId === projectId && isListed(thread)))

// Hidden projects are left out unless the filter picks one or a search finds it.
const listedProjects = (projects: ReadonlyArray<Project>, filter: ProjectChoice | null, query: string) =>
  projects.filter(
    (project) =>
      project.archived !== true && (filter === null ? query !== '' || !isHidden(project) : filter === project.id)
  )

const queryOf = (search: string) => search.trim().toLowerCase()

const matcherOf = (project: Project | null, query: string) => {
  const nameMatches = project !== null && query !== '' && project.name.toLowerCase().includes(query)
  const matches = (text: string) => nameMatches || text.toLowerCase().includes(query)
  return { nameMatches, matches }
}

const rowsOf = (entry: PinnedEntry) => (entry.kind === 'thread' ? entry.rows : entry.node.rows)

// A thread goes to its own pinned worktree first, then where its parent went, then to its own pin.
const takePinned = (
  active: Array<Thread>,
  project: Project | null,
  worktreePins: ReadonlyArray<WorktreePin>
): { entries: Array<PinnedEntry>; rest: Array<Thread> } => {
  const pins = project === null ? [] : worktreePins.filter((pin) => pin.projectId === project.id)
  if (pins.length === 0 && !active.some((thread) => thread.pinnedAt !== null)) return { entries: [], rest: active }

  const worktrees = madeWorktrees(active)
  const byCheckout = new Map<string, PinnedEntry>()
  if (project !== null) {
    for (const { worktree, pinnedAt } of pins) {
      const path = worktree?.path ?? null
      if (worktree) worktrees.set(worktree.path, worktree)
      const node: BranchNode = { kind: 'branch', key: branchKey(project.id, path), worktree, rows: [] }
      byCheckout.set(path ?? HOME, {
        kind: 'worktree',
        key: worktreePinKey(project.id, path),
        pinnedAt,
        project,
        node
      })
    }
  }
  const entries = [...byCheckout.values()]
  const placed = new Map<string, { entry: PinnedEntry; depth: number }>()
  for (const { thread } of nestSubThreads(pinnedFirst(active))) {
    const checkout = project === null ? null : checkoutOf(thread, project, worktrees)
    const parent = thread.parent ? placed.get(thread.parent.threadId) : undefined
    let entry = (checkout === null ? undefined : byCheckout.get(checkout)) ?? parent?.entry
    if (!entry) {
      if (thread.pinnedAt === null) continue
      entry = { kind: 'thread', key: threadPinKey(thread.id), pinnedAt: thread.pinnedAt, rows: [] }
      entries.push(entry)
    }
    const depth = parent?.entry === entry ? parent.depth + 1 : 0
    rowsOf(entry).push({ thread, depth })
    placed.set(thread.id, { entry, depth })
  }
  return { entries, rest: active.filter((thread) => !placed.has(thread.id)) }
}

// A pinned thread stays above the sub-threads a search finds.
const matchingEntry = (entry: PinnedEntry, matches: (text: string) => boolean): PinnedEntry | null => {
  if (entry.kind === 'worktree') {
    const { node } = entry
    if (node.worktree && matches(node.worktree.branch)) return entry
    const rows = node.rows.filter((row) => matches(row.thread.title))
    if (rows.length === node.rows.length && rows.length > 0) return entry
    return rows.length === 0 ? null : { ...entry, node: { ...node, rows } }
  }
  const [top, ...below] = entry.rows
  if (!top) return null
  const found = below.filter((row) => matches(row.thread.title))
  return matches(top.thread.title) || found.length > 0 ? { ...entry, rows: [top, ...found] } : null
}

const NO_THREADS: Buckets = { active: [], snoozed: [], settled: [] }

export const railLists = (
  threads: ReadonlyArray<Thread>,
  projects: ReadonlyArray<Project>,
  filter: ProjectChoice | null,
  search: string,
  now: number,
  order: RailOrder,
  pinning: Pinning
): RailLists => {
  const query = queryOf(search)
  const byProject = bucketsByProject(threads, now, order)
  const pinned: Array<PinnedEntry> = []
  const groupOf = (project: Project | null): RailGroup | null => {
    const key = project?.id ?? NO_PROJECT
    const all = byProject.get(key) ?? NO_THREADS
    const { nameMatches, matches } = matcherOf(project, query)
    const { entries, rest } = takePinned(all.active, project, pinning.worktrees)
    for (const entry of entries) {
      const shown = query === '' || nameMatches ? entry : matchingEntry(entry, matches)
      if (shown) pinned.push(shown)
    }
    const isShown = (thread: Thread) => matches(thread.title)
    const active = rest.filter(isShown)
    const snoozed = all.snoozed.filter(isShown)
    const isEmpty = active.length + snoozed.length === 0
    if (isEmpty && !nameMatches && (project === null || query !== '')) return null
    return { key, project, active: pinnedFirst(active), snoozed }
  }
  const groups = orderedListed(byProject, projects, filter, query, order).map(groupOf)
  if (filter === null || filter === NO_PROJECT) groups.push(groupOf(null))
  return { groups: groups.filter((group) => group !== null), pinned: orderPins(pinned, pinning.order) }
}

const orderedListed = (
  byProject: ReadonlyMap<string, Buckets>,
  projects: ReadonlyArray<Project>,
  filter: ProjectChoice | null,
  query: string,
  order: RailOrder
) =>
  orderProjects(listedProjects(projects, filter, query), order, (project) => {
    const buckets = byProject.get(project.id)
    return buckets ? latestOf([...buckets.active, ...buckets.snoozed, ...buckets.settled]) : 0
  })

// The narrow rail has no Pinned section: a project's tile opens its first thread, a pinned one before the others.
export const projectTiles = (
  threads: ReadonlyArray<Thread>,
  projects: ReadonlyArray<Project>,
  now: number,
  order: RailOrder
) => {
  const byProject = bucketsByProject(threads, now, order)
  return orderedListed(byProject, projects, null, '', order).map((project) => ({
    project,
    threadId: pinnedFirst(byProject.get(project.id)?.active ?? [])[0]?.id ?? null
  }))
}

export const settledThreads = (
  threads: ReadonlyArray<Thread>,
  projects: ReadonlyArray<Project>,
  filter: ProjectChoice | null,
  search: string
): Array<Thread> => {
  const query = queryOf(search)
  const matchers = new Map<string, ReturnType<typeof matcherOf>>(
    listedProjects(projects, filter, query).map((project) => [project.id, matcherOf(project, query)])
  )
  if (filter === null || filter === NO_PROJECT) matchers.set(NO_PROJECT, matcherOf(null, query))
  return threads
    .filter(
      (thread) =>
        thread.settledAt !== null &&
        isListed(thread) &&
        matchers.get(thread.projectId ?? NO_PROJECT)?.matches(thread.title) === true
    )
    .toSorted((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0))
}

const sameList = (a: ReadonlyArray<Thread>, b: ReadonlyArray<Thread>) =>
  a.length === b.length && a.every((thread, index) => thread === b[index])

export const sameGroup = (a: RailGroup, b: RailGroup) =>
  a.project === b.project && sameList(a.active, b.active) && sameList(a.snoozed, b.snoozed)

const sameRows = (a: ReadonlyArray<ThreadRow>, b: ReadonlyArray<ThreadRow>) =>
  a.length === b.length && a.every((row, index) => row.thread === b[index]?.thread && row.depth === b[index].depth)

export const samePinned = (a: PinnedEntry, b: PinnedEntry) => {
  if (a.kind === 'thread' || b.kind === 'thread') return a.kind === b.kind && sameRows(rowsOf(a), rowsOf(b))
  return a.project === b.project && a.node.worktree === b.node.worktree && sameRows(a.node.rows, b.node.rows)
}

// Every reply token changes `threads`; handing back what it did not touch lets those rows skip the render.
export const createReuse = <T extends { key: string }>(isSame: (a: T, b: T) => boolean) => {
  let previous = new Map<string, T>()
  return (items: Array<T>) => {
    const next = items.map((item) => {
      const before = previous.get(item.key)
      return before && isSame(before, item) ? before : item
    })
    previous = new Map(next.map((item) => [item.key, item]))
    return next
  }
}

export const createListReuse = () => {
  let previous: Array<Thread> = []
  return (list: Array<Thread>) => {
    if (!sameList(previous, list)) previous = list
    return previous
  }
}
