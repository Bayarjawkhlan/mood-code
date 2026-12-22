import type { Thread } from '@/features/workspace/types'
import { workerState } from './states'
import type { OpenRequests, WorkerState } from './states'
import { childrenOf, isBusy } from './views'

export type DockGroup = 'needsAnswer' | 'working' | 'waiting' | 'blocked' | 'failed' | 'stopped' | 'completed'

// The order of the rows and of the counts.
export const DOCK_GROUPS = [
  'needsAnswer',
  'failed',
  'blocked',
  'working',
  'waiting',
  'completed',
  'stopped'
] as const satisfies ReadonlyArray<DockGroup>

export const dockGroupOf = (state: WorkerState): DockGroup => {
  switch (state.kind) {
    case 'approval':
    case 'input':
    case 'asked':
      return 'needsAnswer'
    case 'starting':
    case 'running':
      return 'working'
    case 'dependencies':
    case 'slot':
    case 'new':
      return 'waiting'
    case 'blocked':
    case 'failed':
    case 'stopped':
    case 'completed':
      return state.kind
  }
}

export type DockRow = { thread: Thread; state: WorkerState; group: DockGroup }

// What the user closed or put away stays out, unless it works again.
const isShown = (thread: Thread) => isBusy(thread) || (thread.settledAt === null && thread.archivedAt === null)

export const dockRows = (
  threads: ReadonlyArray<Thread>,
  parentId: string,
  requestsOf: (threadId: string) => OpenRequests,
  now: number
): Array<DockRow> =>
  childrenOf(threads, parentId)
    .filter(isShown)
    .map((thread) => {
      const state = workerState(thread, threads, requestsOf(thread.id), now)
      return { thread, state, group: dockGroupOf(state) }
    })
    .toSorted(
      (a, b) => DOCK_GROUPS.indexOf(a.group) - DOCK_GROUPS.indexOf(b.group) || a.thread.createdAt - b.thread.createdAt
    )

export const dockCounts = (rows: ReadonlyArray<DockRow>) =>
  DOCK_GROUPS.map((group) => ({ group, count: rows.filter((row) => row.group === group).length })).filter(
    ({ count }) => count > 0
  )

export const elapsedOf = (thread: Thread, now: number) =>
  thread.turnStartedAt === null ? thread.lastTurnDurationMs : now - thread.turnStartedAt
