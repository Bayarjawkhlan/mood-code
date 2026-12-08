import type { ProjectView, ThreadSummary } from '@mood-code/protocol'

export type ThreadFilter = { projectId: string | null; query: string }

function matches(thread: ThreadSummary, filter: ThreadFilter) {
  if (filter.projectId && thread.projectId !== filter.projectId) return false
  const query = filter.query.trim().toLowerCase()
  return !query || thread.title.toLowerCase().includes(query)
}

export function splitThreads(threads: Record<string, ThreadSummary>, filter: ThreadFilter) {
  const active: ThreadSummary[] = []
  const settled: ThreadSummary[] = []
  for (const thread of Object.values(threads)) {
    if (!matches(thread, filter)) continue
    if (thread.status === 'settled' || thread.settledAt !== null) settled.push(thread)
    else active.push(thread)
  }
  active.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastActivityAt - a.lastActivityAt)
  settled.sort((a, b) => (b.settledAt ?? b.lastActivityAt) - (a.settledAt ?? a.lastActivityAt))
  return { active, settled }
}

// The desktop's own projects have no environment name; null stands for them. Two or more means the desktop relays
// threads from other computers, so lists name the machine and a new thread asks which one runs it.
export function environmentNames(projects: readonly ProjectView[]): (string | null)[] {
  const names = new Set<string | null>([null])
  for (const project of projects) if (!project.archived) names.add(project.environmentName ?? null)
  return [...names]
}
