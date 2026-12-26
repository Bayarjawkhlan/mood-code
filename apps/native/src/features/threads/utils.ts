import { msg, plural } from '@lingui/core/macro'
import type { ProjectView, ThreadSummary, TurnSubThreadsView } from '@mood-code/protocol'

import type { EnvironmentFilter, ThreadSorting } from '@/connection/storage'
import type { Translate } from '@/locales/i18n'
import { isOnBotPage } from '@/stores/threads'

// The statuses a thread row can show, most urgent first.
const THREAD_RINGS = ['needsYou', 'working', 'doneUnread', 'snoozed', 'idle'] as const

export type ThreadRing = (typeof THREAD_RINGS)[number]

export function threadRing(thread: ThreadSummary): ThreadRing {
  if (thread.status === 'waitingApproval' || thread.pendingApprovals > 0 || (thread.pendingQuestions ?? 0) > 0)
    return 'needsYou'
  if (thread.status === 'running') return 'working'
  if (thread.status === 'snoozed') return 'snoozed'
  return thread.unread ? 'doneUnread' : 'idle'
}

export function mostUrgentRing(threads: readonly ThreadSummary[]): ThreadRing {
  const rings = new Set(threads.map(threadRing))
  return THREAD_RINGS.find((ring) => rings.has(ring)) ?? 'idle'
}

// The desktop refuses these on a bot's chats and looks.
export function rowAllows(thread: ThreadSummary) {
  const isHomeChat = thread.bot?.role === 'chat' && thread.bot.isHome
  return { settle: !isHomeChat && thread.bot?.role !== 'look', snooze: !isOnBotPage(thread) }
}

export type ThreadFilter = { projectId: string | null; environment: EnvironmentFilter | null; query: string }

// A desktop thread whose turns run on one of its environments counts as running there.
export function whereItRuns(thread: ThreadSummary): string | null {
  return thread.runsOn?.name ?? thread.environmentName ?? null
}

function matches(thread: ThreadSummary, filter: ThreadFilter) {
  if (filter.projectId && thread.projectId !== filter.projectId) return false
  if (filter.environment && whereItRuns(thread) !== filter.environment.environment) return false
  const query = filter.query.trim().toLowerCase()
  return !query || thread.title.toLowerCase().includes(query)
}

export function splitThreads(
  threads: Record<string, ThreadSummary>,
  filter: ThreadFilter,
  sorting: ThreadSorting = 'activity'
) {
  const active: ThreadSummary[] = []
  const settled: ThreadSummary[] = []
  for (const thread of Object.values(threads)) {
    if (thread.scheduleId !== undefined || isOnBotPage(thread) || !matches(thread, filter)) continue
    if (thread.status === 'settled' || thread.settledAt !== null) settled.push(thread)
    else active.push(thread)
  }
  const byTitle = (a: ThreadSummary, b: ThreadSummary) => a.title.localeCompare(b.title)
  active.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) || (sorting === 'title' ? byTitle(a, b) : b.lastActivityAt - a.lastActivityAt)
  )
  settled.sort((a, b) =>
    sorting === 'title' ? byTitle(a, b) : (b.settledAt ?? b.lastActivityAt) - (a.settledAt ?? a.lastActivityAt)
  )
  return { active, settled }
}

// Groups keep the order of each project's first thread, so the sort still decides which group comes first.
export function groupByProject(threads: readonly ThreadSummary[]) {
  const groups = new Map<string | null, ThreadSummary[]>()
  for (const thread of threads) {
    const group = groups.get(thread.projectId)
    if (group) group.push(thread)
    else groups.set(thread.projectId, [thread])
  }
  return [...groups].map(([projectId, list]) => ({ projectId, threads: list }))
}

// The desktop's own projects have no environment name; null stands for them. Two or more means the desktop relays
// threads from other computers, so lists name the machine and a new thread asks which one runs it.
export function environmentNames(
  projects: readonly ProjectView[],
  threads: readonly ThreadSummary[] = []
): (string | null)[] {
  const names = new Set<string | null>([null])
  for (const project of projects) if (!project.archived) names.add(project.environmentName ?? null)
  for (const thread of threads) if (thread.runsOn) names.add(thread.runsOn.name)
  return [...names]
}

// Under an environment filter, a desktop project stays pickable while one of its threads runs there.
export function projectRunsOn(project: ProjectView, environment: string | null, threads: readonly ThreadSummary[]) {
  if ((project.environmentName ?? null) === environment) return true
  return threads.some((thread) => thread.projectId === project.id && whereItRuns(thread) === environment)
}

// A saved environment the desktop no longer reaches falls back to every environment.
export function liveEnvironmentFilter(
  saved: EnvironmentFilter | null,
  environments: readonly (string | null)[]
): EnvironmentFilter | null {
  return saved && environments.includes(saved.environment) ? saved : null
}

export function runningSubagents(thread: ThreadSummary | undefined): TurnSubThreadsView | null {
  const counts = thread?.turnSubThreads
  return counts && counts.running > 0 ? counts : null
}

export function subagentsRunningLabel(t: Translate, { running, started }: TurnSubThreadsView) {
  return t(
    msg`${plural(started, { one: `${running} of # subagent running`, other: `${running} of # subagents running` })}`
  )
}
