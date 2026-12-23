import type { JobView } from './types'

const AHEAD_MS = 12 * 60 * 60 * 1000

// When the job goes on without the user, or null when it will not by itself. One that waits for other jobs says null:
// those decide.
const goesOnAt = ({ column, reason }: JobView, isPaused: boolean): number | null => {
  if (column === 'implementing') return 0
  switch (reason?.kind) {
    case 'landing':
    case 'next':
      return 0
    case 'interrupted':
      return isPaused ? null : 0
    case 'planned':
    case 'limit':
    case 'usageHigh':
      return reason.at
    case 'accountLimit':
    case 'reviewWaits':
      return reason.at ?? 0
    default:
      return null
  }
}

export const areJobsGoing = (
  { views, isPaused }: { views: ReadonlyMap<string, JobView>; isPaused: boolean },
  now: number
) =>
  [...views.values()].some((view) => {
    const at = goesOnAt(view, isPaused)
    return at !== null && at <= now + AHEAD_MS
  })
