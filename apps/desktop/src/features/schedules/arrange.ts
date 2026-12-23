import { baseName } from '@/features/files/paths'
import type { Schedule, ScheduleRun, ScheduleSort } from './types'

const RESULT_ORDER: Record<ScheduleRun['status'], number> = {
  failed: 1,
  timedOut: 1,
  running: 2,
  queued: 2,
  stopped: 3,
  skipped: 4,
  done: 5
}

// What needs a look comes first.
const resultRank = (schedule: Schedule) => {
  if (schedule.problem !== null) return 0
  const [last] = schedule.history
  return last ? RESULT_ORDER[last.status] : 6
}

const byName = (a: Schedule, b: Schedule) => a.name.localeCompare(b.name)

const comparers = (
  nextTimes: Readonly<Record<string, number>>
): Record<ScheduleSort, (a: Schedule, b: Schedule) => number> => ({
  next: (a, b) => (nextTimes[a.id] ?? Infinity) - (nextTimes[b.id] ?? Infinity) || byName(a, b),
  name: byName,
  result: (a, b) =>
    resultRank(a) - resultRank(b) || (b.history[0]?.startedAt ?? 0) - (a.history[0]?.startedAt ?? 0) || byName(a, b)
})

export const matchesSearch = (texts: ReadonlyArray<string | null>, search: string) => {
  const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const text = texts.join('\n').toLocaleLowerCase()
  return words.every((word) => text.includes(word))
}

export const arrangeSchedules = (
  schedules: ReadonlyArray<Schedule>,
  search: string,
  sort: ScheduleSort,
  nextTimes: Readonly<Record<string, number>>
) =>
  schedules
    .filter((schedule) => matchesSearch([schedule.name, schedule.description, schedule.folder], search))
    .sort(comparers(nextTimes)[sort])

export type ScheduleGroup = { folder: string | null; name: string | null; schedules: Array<Schedule> }

// Groups by folder in the order of their first automation; those without a project come last.
export const groupByFolder = (schedules: ReadonlyArray<Schedule>): Array<ScheduleGroup> => {
  const groups = new Map<string | null, Array<Schedule>>()
  for (const schedule of schedules) groups.set(schedule.folder, [...(groups.get(schedule.folder) ?? []), schedule])
  return [...groups]
    .map(([folder, members]) => ({ folder, name: folder === null ? null : baseName(folder), schedules: members }))
    .sort((a, b) => Number(a.folder === null) - Number(b.folder === null))
}
