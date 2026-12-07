import type { ThreadSummary } from '@mood-code/protocol'

export type ThreadFilter = { projectId: string | null; query: string }

function matches(thread: ThreadSummary, filter: ThreadFilter) {
  if (filter.projectId && thread.projectId !== filter.projectId) return false
  const query = filter.query.trim().toLowerCase()
  return !query || thread.title.toLowerCase().includes(query)
}

export function splitThreads(threads: Record<string, ThreadSummary>, filter: ThreadFilter) {
  const active: Array<ThreadSummary> = []
  const settled: Array<ThreadSummary> = []
  for (const thread of Object.values(threads)) {
    if (!matches(thread, filter)) continue
    if (thread.status === 'settled' || thread.settledAt !== null) settled.push(thread)
    else active.push(thread)
  }
  active.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastActivityAt - a.lastActivityAt)
  settled.sort((a, b) => (b.settledAt ?? b.lastActivityAt) - (a.settledAt ?? a.lastActivityAt))
  return { active, settled }
}
