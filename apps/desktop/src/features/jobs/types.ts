import type { ModelChoice } from '@/features/models/types'
import type { ProjectId, PromptImage } from '@/features/workspace/types'
import type { BOARD_LAYOUTS, BUILT_IN_RECIPES, JOB_COLUMNS, JOB_EVENT_KINDS, STAGES } from './constants'

export type JobColumn = (typeof JOB_COLUMNS)[number]

export type JobStage = (typeof STAGES)[number]

// A built-in recipe's id, or the id of one the user made.
export type RecipeId = (typeof BUILT_IN_RECIPES)[number]['id'] | (string & {})

export type JobGroup = 'needsYou' | 'wave' | 'planned' | 'paused' | 'toReview' | 'finished'

export type JobCheck = { id: string; text: string }

export type JobFile = { path: string; name: string; isDir: boolean; size: number }

// Text somebody else wrote, kept apart from the owner's own so a prompt can mark it as data.
export type JobQuote = { label: string; url: string | null; text: string }

export type JobSource =
  | { kind: 'thread'; threadId: string; title: string }
  | { kind: 'issue'; number: number; url: string }
  | { kind: 'job'; jobId: string; title: string }

export type CloseReason = 'accepted' | 'anotherWay' | 'notNeeded'

export type PauseReason = 'user' | 'interrupted'

// What was last asked for, and when. Where the job stands also depends on its thread, so only the engine reads this.
export type JobPhase =
  | { kind: 'pending'; at: number }
  | { kind: 'queued'; at: number }
  | { kind: 'running'; at: number }
  | { kind: 'paused'; at: number; why: PauseReason }
  | { kind: 'stopped'; at: number }
  | { kind: 'handedIn'; at: number }
  | { kind: 'finished'; at: number; how: CloseReason }

export type HandInCheck = { id: string; met: boolean; proof: string }

export type HandIn = { at: number; summary: string; checks: Array<HandInCheck>; followUps: Array<string> }

export type JobLimits = { minutes: number | null; tokens: number | null; costUsd: number | null }

export type JobFacts = {
  added: number
  removed: number
  files: number
  tokens: number | null
  costUsd: number | null
  workedMs: number
}

// Kept beside the thread's own record, which goes when its worktree is removed or the thread is deleted.
export type JobWork = { base: string; branch: string; path: string | null }

export type JobEventKind = (typeof JOB_EVENT_KINDS)[number]

export type JobEvent = { at: number; kind: JobEventKind; text: string | null }

export type Job = {
  id: string
  title: string
  description: string
  images: Array<PromptImage>
  files: Array<JobFile>
  quote: JobQuote | null
  doneWhen: Array<JobCheck>
  // Null once its project was removed; it cannot start until it gets another.
  projectId: ProjectId | null
  recipe: RecipeId
  // Null follows the project's choice for new threads.
  choice: ModelChoice | null
  // Null for a job that only waits for a time.
  wave: number | null
  after: Array<string>
  // Jobs it would wait for, had the user not said to go on without them.
  without: Array<string>
  startAt: number | null
  // Its time came while Mood Code was there to see it, so it can no longer be missed.
  isDue: boolean
  limits: JobLimits
  // Its place among the jobs of its group, lowest first.
  order: number
  phase: JobPhase
  // Why the last start failed; it is not tried again until the user does something.
  startError: string | null
  threadId: string | null
  work: JobWork | null
  handIn: HandIn | null
  // The one before the last change; it is only shown.
  lastHandIn: HandIn | null
  handInAskedAt: number | null
  interruptions: number
  facts: JobFacts | null
  source: JobSource | null
  timeline: Array<JobEvent>
  createdAt: number
  startedAt: number | null
  endedAt: number | null
}

export type BlockedBy = { count: number; wave: number | null; title: string }

export type StuckWhy = 'needsYou' | 'paused' | 'stopped' | 'pending'

export type JobReason =
  | { kind: 'startFailed'; text: string }
  | { kind: 'keepsWork' }
  | { kind: 'noProject' }
  | ({ kind: 'blocked' } & BlockedBy)
  | ({ kind: 'review' } & BlockedBy)
  | { kind: 'heldBack'; title: string; why: StuckWhy; count: number }
  | { kind: 'planned'; at: number }
  | { kind: 'factoryPaused' }
  | { kind: 'full'; limit: number; scope: 'all' | 'project' }
  | { kind: 'folderBusy'; title: string }
  // The account is at its usage limit; `at` is null while one job tries whether it still is.
  | { kind: 'accountLimit'; at: number | null }
  | { kind: 'next' }
  | { kind: 'question'; text: string }
  | { kind: 'approval'; tool: string }
  | { kind: 'confirm' }
  | { kind: 'failed'; text: string | null }
  | { kind: 'usageLimit'; resetsAt: number | null }
  | { kind: 'noHandIn' }
  | { kind: 'missed'; at: number }
  | { kind: 'interruptedAgain' }
  | { kind: 'threadDeleted' }
  | { kind: 'paused' }
  | { kind: 'stoppedInThread' }
  | { kind: 'interrupted' }
  | { kind: 'stopping' }
  | { kind: 'limit'; at: number }
  | { kind: 'starting' }
  | { kind: 'handingIn' }
  | { kind: 'handedIn' }
  | { kind: 'stopped' }
  | { kind: 'finished'; how: CloseReason | 'settled' | 'threadDeleted' }

export type JobView = {
  id: string
  column: JobColumn
  group: JobGroup | null
  stage: JobStage | null
  reason: JobReason | null
  // An agent of this job is in a turn, even one that waits for an answer. Nothing may start on it, and moving it off
  // the board's running side has to stop it first.
  isOpen: boolean
  holdsSlot: boolean
  subThreads: number
}

export type JobRequest =
  | { kind: 'question'; text: string; since: number }
  | { kind: 'approval'; tool: string; since: number }

export type FactoryLimits = { total: number; perProject: number }

export type BoardLayout = (typeof BOARD_LAYOUTS)[number]

export type QueuePlan = { wave: number | null; after: Array<string>; startAt: number | null }

export type JobDraft = Pick<
  Job,
  'title' | 'description' | 'images' | 'files' | 'quote' | 'doneWhen' | 'projectId' | 'recipe' | 'choice' | 'source'
>
