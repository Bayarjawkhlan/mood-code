import type { ModelChoice } from '@/features/models/types'
import { T0, aPrompt, aThread, link } from '@/features/orchestration/fixtures'
import type { ProjectId, PromptRequest, Thread } from '@/features/workspace/types'
import { boardOf } from './engine'
import type { JobsWorld } from './engine'
import { NO_TRIES } from './gate'
import { recipeOf } from './recipes'
import type { CheckRun, HandIn, Job, JobChange, ReviewRun } from './types'

export { T0 }

export const HOUR = 60 * 60 * 1000

export const P1 = 'p1' as ProjectId

export const P2 = 'p2' as ProjectId

export const aRequest = (patch: Partial<PromptRequest> = {}): PromptRequest => ({
  source: 'github',
  requestId: null,
  requester: 'mallory',
  asker: 'asker',
  access: 'supervised',
  reference: null,
  url: null,
  text: null,
  trigger: null,
  reply: false,
  ...patch
})

export const aJob = (id: string, patch: Partial<Job> = {}): Job => ({
  id,
  title: `Job ${id}`,
  description: '',
  images: [],
  files: [],
  quote: null,
  doneWhen: [],
  projectId: P1,
  recipe: 'quick',
  kind: 'code',
  kindBy: 'guess',
  wantsReview: true,
  choice: null,
  wave: null,
  after: [],
  without: [],
  startAt: null,
  isDue: false,
  limits: { minutes: null, tokens: null, costUsd: null },
  granted: null,
  waits: [],
  readSpent: null,
  order: 0,
  phase: { kind: 'pending', at: T0 },
  startError: null,
  threadId: null,
  work: null,
  isReadOnly: false,
  move: null,
  report: null,
  baseCommit: null,
  handIn: null,
  lastHandIn: null,
  handInAskedAt: null,
  change: null,
  check: null,
  review: null,
  tries: NO_TRIES,
  hadObjection: false,
  landing: null,
  landed: null,
  risk: null,
  isHeldBack: false,
  bringsOthers: false,
  mayPush: false,
  nextBase: null,
  plan: null,
  note: null,
  touches: [],
  interruptions: 0,
  facts: null,
  source: null,
  request: null,
  textBy: null,
  checkYes: null,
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
  aJob(id, {
    wave: 1,
    phase: { kind: 'running', at: T0 },
    threadId: `t-${id}`,
    startedAt: T0,
    ...patch
  })

const worktree = (name: string) => ({
  base: 'main',
  branch: name,
  path: `/wt/${name}`,
  root: `/wt/${name}`
})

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
  aThread(id, {
    projectId: P1,
    parent: link({ threadId: parentId }),
    worktree: worktree(id),
    ...patch
  })

export const aHandIn = (at = T0 + 5): HandIn => ({
  at,
  summary: 'Built it',
  checks: [],
  followUps: [],
  noChange: null
})

// What Git said after the turn that `ended` makes.
export const aChange = (patch: Partial<JobChange> = {}): JobChange => ({
  at: T0 + 20,
  tree: 'tree-1',
  added: 3,
  removed: 1,
  fileCount: 1,
  files: ['src/a.ts'],
  inputs: [],
  problem: null,
  snapshot: 'commit-1',
  notCommitted: null,
  isOnBase: false,
  kind: null,
  ...patch
})

export const aCheck = (outcome: CheckRun['outcome'] = 'passed', patch: Partial<CheckRun> = {}): CheckRun => ({
  at: T0 + 30,
  tree: 'tree-1',
  command: 'pnpm test',
  outcome,
  code: outcome === 'passed' ? 0 : 1,
  output: '',
  durationMs: 1000,
  ...patch
})

export const aReview = (verdict: ReviewRun['verdict'], patch: Partial<ReviewRun> = {}): ReviewRun => ({
  at: T0 + 40,
  tree: 'tree-1',
  threadId: 'reviewer',
  instanceId: 'codex:default',
  by: 'Codex',
  verdict,
  summary: 'Read it',
  findings: verdict === 'changes' ? [{ severity: 'serious', file: 'src/a.ts', line: 3, text: 'Wrong' }] : [],
  checks: [],
  ...patch
})

export const aChoice = (instanceId: string): ModelChoice => ({
  instanceId,
  model: null,
  effort: null,
  fast: false,
  ultracode: false,
  access: 'supervised'
})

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
  recipeOf: (job) => recipeOf(job, []),
  commandOf: () => null,
  overLimitOf: () => null,
  highUsageOf: () => null,
  highUsageFor: () => null,
  looking: new Set(),
  checking: new Set(),
  landing: new Set(),
  checksAtOnce: 2,
  reviewersOf: () => [aChoice('codex:default'), aChoice('claude:default')],
  readsOnly: (job) => job.isReadOnly,
  noReviewerFor: () => ({ kind: 'noReviewer', why: 'canWrite', by: 'Gemini' }),
  ...patch
})

export const viewIn = (world: JobsWorld, id: string) => {
  const view = boardOf(world).views.get(id)
  if (!view) throw new Error(`No job ${id}`)
  return view
}
