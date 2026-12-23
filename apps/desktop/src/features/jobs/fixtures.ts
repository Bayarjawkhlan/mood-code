import { T0, aPrompt, aThread, link } from '@/features/orchestration/fixtures'
import type { ProjectId, Thread } from '@/features/workspace/types'
import { boardOf } from './engine'
import type { JobsWorld } from './engine'
import type { Job } from './types'

export { T0 }

export const HOUR = 60 * 60 * 1000

export const P1 = 'p1' as ProjectId

export const P2 = 'p2' as ProjectId

export const aJob = (id: string, patch: Partial<Job> = {}): Job => ({
  id,
  title: `Job ${id}`,
  description: '',
  images: [],
  files: [],
  quote: null,
  doneWhen: [],
  projectId: P1,
  recipe: 'standard',
  choice: null,
  wave: null,
  after: [],
  without: [],
  startAt: null,
  isDue: false,
  limits: { minutes: null, tokens: null, costUsd: null },
  order: 0,
  phase: { kind: 'pending', at: T0 },
  startError: null,
  threadId: null,
  work: null,
  handIn: null,
  lastHandIn: null,
  handInAskedAt: null,
  interruptions: 0,
  facts: null,
  source: null,
  timeline: [],
  createdAt: T0,
  startedAt: null,
  endedAt: null,
  ...patch
})

export const queued = (id: string, wave: number | null = 1, patch: Partial<Job> = {}): Job =>
  aJob(id, { wave, phase: { kind: 'queued', at: T0 }, ...patch })

// A job with a thread of its own, `t-<id>`.
export const running = (id: string, patch: Partial<Job> = {}): Job =>
  aJob(id, { wave: 1, phase: { kind: 'running', at: T0 }, threadId: `t-${id}`, startedAt: T0, ...patch })

export const worktree = (name: string) => ({ base: 'main', branch: name, path: `/wt/${name}`, root: `/wt/${name}` })

export const threadOf = (id: string, patch: Partial<Thread> = {}): Thread =>
  aThread(`t-${id}`, {
    projectId: P1,
    worktree: worktree(id),
    items: [aPrompt('do it', { sentAt: T0 })],
    ...patch
  })

export const atWork = (id: string, patch: Partial<Thread> = {}) => threadOf(id, { turnStartedAt: T0 + 1, ...patch })

export const ended = (id: string, status: 'done' | 'failed' | 'stopped' = 'done', patch: Partial<Thread> = {}) =>
  threadOf(id, { lastTurnStatus: status, lastTurnEndedAt: T0 + 10, ...patch })

export const subOf = (id: string, parentId: string, patch: Partial<Thread> = {}) =>
  aThread(id, { projectId: P1, parent: link({ threadId: parentId }), worktree: worktree(id), ...patch })

export const aHandIn = (at = T0 + 5) => ({ at, summary: 'Built it', checks: [], followUps: [] })

export const aWorld = (patch: Partial<JobsWorld> = {}): JobsWorld => ({
  now: T0 + HOUR,
  jobs: [],
  threads: [],
  requests: new Map(),
  hasMail: () => false,
  launching: new Set(),
  isPaused: false,
  limits: { total: 3, perProject: 3 },
  sharedProjects: new Set(),
  accountOf: () => 'claude:default',
  ...patch
})

export const viewIn = (world: JobsWorld, id: string) => {
  const view = boardOf(world).views.get(id)
  if (!view) throw new Error(`No job ${id}`)
  return view
}
