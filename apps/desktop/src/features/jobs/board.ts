import type { Thread } from '@/features/workspace/types'
import { JOB_COLUMNS } from './constants'
import type { Job, JobColumn, JobGroup, JobView } from './types'

export type PlacedJob = { job: Job; view: JobView }

export type BoardGroup = {
  key: string
  group: JobGroup | null
  wave: number | null
  jobs: Array<PlacedJob>
}

export type BoardColumn = {
  column: JobColumn
  count: number
  groups: Array<BoardGroup>
}

export type BoardFilter = { projectId: string | null; search: string }

// Where a carried card would land. Without a group it lands in the column, wherever its own kind goes.
export type DropTarget = {
  column: JobColumn
  groupKey: string | null
  beforeId: string | null
}

const GROUP_ORDER: ReadonlyArray<JobGroup> = ['needsYou', 'wave', 'planned', 'paused', 'toReview', 'finished']

const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

export const matchesSearch = (texts: ReadonlyArray<string>, search: string) => {
  const words = fold(search).split(/\s+/).filter(Boolean)
  const all = fold(texts.join('\n'))
  return words.every((word) => all.includes(word))
}

export const groupKeyOf = (job: Pick<Job, 'wave'>, view: Pick<JobView, 'group'>) =>
  view.group === null ? 'all' : view.group === 'wave' ? `wave-${job.wave ?? 0}` : view.group

const byOrder = (a: PlacedJob, b: PlacedJob) =>
  a.job.order - b.job.order || a.job.createdAt - b.job.createdAt || (a.job.id < b.job.id ? -1 : 1)

const endOf = ({ job }: PlacedJob) => Math.max(job.endedAt ?? 0, job.phase.at)

const newestEndFirst = (a: PlacedJob, b: PlacedJob) => endOf(b) - endOf(a)

const startOf = ({ job, view }: PlacedJob) =>
  view.reason?.kind === 'limit' || view.reason?.kind === 'planned' ? view.reason.at : (job.startAt ?? 0)

const sorterOf = (column: JobColumn, group: JobGroup | null) => {
  if (group === 'planned') return (a: PlacedJob, b: PlacedJob) => startOf(a) - startOf(b)
  if (group === 'needsYou' || group === 'paused')
    return (a: PlacedJob, b: PlacedJob) => b.job.phase.at - a.job.phase.at || byOrder(a, b)
  if (column === 'done') return newestEndFirst
  if (column === 'implementing') return (a: PlacedJob, b: PlacedJob) => a.job.phase.at - b.job.phase.at || byOrder(a, b)
  return byOrder
}

export const boardColumns = (
  jobs: ReadonlyArray<Job>,
  views: ReadonlyMap<string, JobView>,
  { projectId, search }: BoardFilter
): Array<BoardColumn> => {
  const columns = new Map(JOB_COLUMNS.map((column) => [column, new Map<string, BoardGroup>()]))
  for (const job of jobs) {
    const view = views.get(job.id)
    if (!view || (projectId !== null && job.projectId !== projectId)) continue
    if (search !== '' && !matchesSearch([job.title, job.description], search)) continue
    const groups = columns.get(view.column)
    const key = groupKeyOf(job, view)
    const group = groups?.get(key) ?? {
      key,
      group: view.group,
      wave: view.group === 'wave' ? (job.wave ?? 0) : null,
      jobs: []
    }
    group.jobs.push({ job, view })
    groups?.set(key, group)
  }
  return [...columns].map(([column, groups]) => {
    const sorted = [...groups.values()].sort(
      (a, b) =>
        (a.group === null ? 0 : GROUP_ORDER.indexOf(a.group)) - (b.group === null ? 0 : GROUP_ORDER.indexOf(b.group)) ||
        (a.wave ?? 0) - (b.wave ?? 0)
    )
    for (const group of sorted) group.jobs.sort(sorterOf(column, group.group))
    return {
      column,
      count: sorted.reduce((sum, group) => sum + group.jobs.length, 0),
      groups: sorted
    }
  })
}

// Only these keep the order the user gives them; the others sort by time.
export const canOrder = (column: JobColumn, group: JobGroup | null) => column === 'pending' || group === 'wave'

const orderedIds = (column: BoardColumn, groupKey: string) =>
  column.groups.find((group) => group.key === groupKey)?.jobs.map(({ job }) => job.id) ?? []

// The next place in one direction for a card carried with the keyboard. Sideways it goes to the column as a whole,
// up and down it steps through the places the user may order.
export const stepTarget = (
  columns: ReadonlyArray<BoardColumn>,
  id: string,
  at: DropTarget,
  key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'
): DropTarget => {
  const index = columns.findIndex(({ column }) => column === at.column)
  const column = columns[index]
  if (!column) return at
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const next = columns[index + (key === 'ArrowRight' ? 1 : -1)]
    return next ? { column: next.column, groupKey: null, beforeId: null } : at
  }
  const places = column.groups
    .filter(({ group }) => canOrder(column.column, group))
    .flatMap(({ key: groupKey }) => [
      ...orderedIds(column, groupKey)
        .filter((other) => other !== id)
        .map((beforeId) => ({ column: column.column, groupKey, beforeId })),
      { column: column.column, groupKey, beforeId: null }
    ])
  const here = places.findIndex((place) => place.groupKey === at.groupKey && place.beforeId === at.beforeId)
  if (here === -1) return (key === 'ArrowDown' ? places[0] : places.at(-1)) ?? at
  return places[here + (key === 'ArrowDown' ? 1 : -1)] ?? at
}

// Where the card is now, as a target, so a carry starts from its own place.
export const placeOf = (columns: ReadonlyArray<BoardColumn>, id: string): DropTarget | null => {
  for (const column of columns)
    for (const group of column.groups) {
      const index = group.jobs.findIndex(({ job }) => job.id === id)
      if (index !== -1)
        return {
          column: column.column,
          groupKey: group.key,
          beforeId: group.jobs[index + 1]?.job.id ?? null
        }
    }
  return null
}

export const isSamePlace = (a: DropTarget | null, b: DropTarget | null) =>
  a?.column === b?.column && a?.groupKey === b?.groupKey && a?.beforeId === b?.beforeId

// Threads that are not jobs stand beside them, by what they are doing. One that is put away is left out.
export const threadColumn = (thread: Thread, isAsking: boolean): JobColumn | null => {
  if (
    thread.settledAt !== null ||
    thread.archivedAt !== null ||
    thread.schedule !== undefined ||
    thread.helper !== undefined
  )
    return null
  if (isAsking) return 'waiting'
  if (thread.turnStartedAt !== null) return 'implementing'
  return thread.lastTurnStatus === 'failed' ? 'waiting' : thread.lastTurnEndedAt === null ? null : 'done'
}
