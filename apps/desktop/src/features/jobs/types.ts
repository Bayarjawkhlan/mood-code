import type { ModelChoice } from '@/features/models/types'
import type { ProjectId, PromptImage, PromptRequest } from '@/features/workspace/types'
import type { CheckInput, GitOperation, JobRisk, LandObstacle } from '@/lib/ipc'
import type {
  BOARD_LAYOUTS,
  BUILT_IN_RECIPES,
  JOB_COLUMNS,
  JOB_EVENT_KINDS,
  JOB_KINDS,
  KIND_SETTERS,
  LAND_MODES,
  STAGES,
  TRACKERS
} from './constants'
import type { LimitKind } from './limits'

export type JobColumn = (typeof JOB_COLUMNS)[number]

export type JobStage = (typeof STAGES)[number]

export type JobKind = (typeof JOB_KINDS)[number]

type KindBy = (typeof KIND_SETTERS)[number]

// A built-in recipe's id, or the id of one the user made.
export type RecipeId = (typeof BUILT_IN_RECIPES)[number]['id'] | (string & {})

export type Recipe = {
  id: RecipeId
  name: string
  // Build is always one of them.
  stages: ReadonlyArray<JobStage>
  // The plan waits for the user's yes.
  planAsks: boolean
  // The agent is asked to spread the work over sub-threads.
  splits: boolean
  instructions: string
  // Null follows the setting, which is the builder's own account and model unless the user picked another.
  reviewer: ModelChoice | null
}

// What the user confirmed for a project. It lives in the app's state only, so nothing in a repository can change it.
export type ProjectCheck = {
  command: string
  minutes: number
  confirmedAt: number
}

export type JobGroup = 'needsYou' | 'wave' | 'planned' | 'paused' | 'toReview' | 'finished'

export type JobCheck = { id: string; text: string }

export type JobFile = {
  path: string
  name: string
  isDir: boolean
  size: number
}

// Text somebody else wrote, kept apart from the owner's own so a prompt can mark it as data.
export type JobQuote = { label: string; url: string | null; text: string }

export type JobSource =
  | { kind: 'thread'; threadId: string; title: string }
  | { kind: 'issue'; number: number; url: string }
  // An app version from before it reads no source and keeps the job.
  // `id` stays when the issue gets another key or its workspace another name. Jobs from before it have none.
  | { kind: 'task'; tracker: (typeof TRACKERS)[number]; id?: string; key: string; url: string }
  | { kind: 'job'; jobId: string; title: string }
  | { kind: 'agent'; threadId: string; title: string }

type CloseReason = 'accepted' | 'merged' | 'anotherWay' | 'notNeeded'

type PauseReason = 'user' | 'interrupted' | LimitKind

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

export type HandIn = {
  at: number
  summary: string
  checks: Array<HandInCheck>
  followUps: Array<string>
  // Those that were made into jobs.
  added?: Array<string>
  // Why the job is done although no file changed.
  noChange: string | null
}

// What Git says the job changed. `tree` names the state of all its files, so two results about the same files can be
// told from two about different ones. It is null without Git.
export type JobChange = {
  at: number
  tree: string | null
  added: number
  removed: number
  fileCount: number
  files: Array<string>
  // What the check depends on and this job changed.
  inputs: Array<CheckInput>
  problem: string | null
  // A commit with exactly these files, for the check and the reviewer. It is null without Git.
  snapshot: string | null
  // Why what is left in the job's worktree is not on its branch.
  notCommitted: NotCommitted | null
  // Its commits are on the base branch already, and Mood Code did not put them there.
  isOnBase: boolean
  // What these files make of the job. Null where nobody asked yet, which counts as Code.
  kind: JobKind | null
}

export type NotCommitted =
  | { kind: 'hookFailed'; text: string }
  | { kind: 'unfinished'; text: GitOperation }
  | { kind: 'otherBranch'; text: string }
  | { kind: 'tooLarge'; text: string }
  // Someone else asked for the job, and a commit would run what its agent may have written into the hooks.
  | { kind: 'asker'; text: string }

type CheckOutcome = 'passed' | 'failed' | 'timedOut' | 'broken' | 'onlyThere'

export type CheckRun = {
  at: number
  tree: string | null
  command: string
  outcome: CheckOutcome
  code: number | null
  output: string
  durationMs: number
}

export type Finding = {
  severity: 'serious' | 'minor'
  file: string | null
  line: number | null
  text: string
}

export type ReviewRun = {
  at: number
  tree: string | null
  threadId: string
  // The account it ran on, and what that is called.
  instanceId: string
  by: string
  // Null while the reviewer reads. 'none' when it ended without an answer.
  verdict: 'pass' | 'changes' | 'none' | null
  summary: string
  findings: Array<Finding>
  checks: Array<HandInCheck>
}

export type JobTries = {
  checkFixes: number
  reviewFixes: number
  empty: number
  commits: number
  merges: number
  checks: number
  // Reviews started since the work last came back, whatever became of them.
  reads: number
  reviews: number
}

export type LandMode = (typeof LAND_MODES)[number]

export type LandBlock =
  | LandObstacle
  | { kind: 'agent'; folder: string; title: string }
  | { kind: 'others'; name: string; count: number; canForward: boolean }

export type CutOff = { obstacle: LandBlock | null; left: Array<string> }

export type LandProblem =
  | { kind: 'conflict'; files: Array<string> }
  | { kind: 'hookFailed'; text: string }
  | { kind: 'notCommitted'; what: NotCommitted }
  | { kind: 'blocked'; obstacle: LandBlock }
  | { kind: 'checkFailed'; output: string }
  // Git could not bring these files of the checkout along, nor back.
  | { kind: 'left'; folder: string; paths: Array<string> }
  | { kind: 'nothing' }
  | { kind: 'keepsMoving' }
  // The branch is not the one the owner said yes to.
  | { kind: 'changed' }
  // Mood Code went away while it was at it. The obstacle keeps its files from being put back; those in `left` stay.
  | ({ kind: 'cutOff' } & CutOff)
  | { kind: 'failed'; text: string }

// A branch is about to move, or was when the app went away. Written down before it does.
// `isFirst` when it only brings the target commits that were there before the job.
export type LandMove = { from: string; commit: string; isFirst?: boolean }

// The branch as the owner saw it. `commit` is null while files were not committed; `tree` then names all of them.
export type LandShown = { commit: string | null; tree: string | null }

// A move that was cut off. It is only ever put right, never carried on, whatever became of the merge it belonged to.
export type LandTidy = Pick<JobLanding, 'by' | 'target' | 'batch'> & {
  projectId: string
  move: LandMove
  // The job it was for, or null when it was the landing branch `night` or the undo of the last merge.
  jobId: string | null
  night: string | null
  isUndo: boolean
  triedAt: number | null
}

// Asked for, and not there yet. Only the lane in landing.ts takes it further.
export type JobLanding = {
  at: number
  by: 'owner' | 'rule'
  target: string
  // The owner saw that nothing vouches for it and wants it all the same.
  isAsIs: boolean
  // Null when a rule began it. What Mood Code merges into the branch on the way takes its place.
  shown: LandShown | null
  move: LandMove | null
  rounds: number
  // Merged together, and undone together.
  batch: string | null
  problem: LandProblem | null
}

export type JobLanded = LandMove & { at: number; target: string }

// The branch that collects a project's jobs through one night.
export type Night = {
  projectId: string
  branch: string
  base: string
  at: number
  lastAt: number
  finish: Pick<JobLanding, 'at' | 'isAsIs' | 'shown' | 'move' | 'rounds' | 'problem'> | null
}

// The last thing Mood Code merged in a project, for as long as it can be taken back.
export type MergeRecord = LandMove & {
  at: number
  target: string
  batch: string | null
  jobs: Array<{ id: string; branch: string; commit: string }>
  night: Night | null
  // Jobs that began on that night's branch and were pointed at its base instead.
  moved: Array<string>
  isUndoing: boolean
  // An undo that Mood Code was closed in. It is asked for again.
  cutOff: CutOff | null
}

// The text is a file of its own in the app's data folder, named after the job.
export type JobReport = { at: number; chars: number }

// Its agent only reads and says that a file has to change, so the job goes on in a worktree with what it found so far.
export type JobMove = { at: number; why: string | null; findings: string }

export type JobPlan = { at: number; text: string; isApproved: boolean }

export type JobLimits = {
  minutes: number | null
  tokens: number | null
  costUsd: number | null
}

// While its agent waits for an answer or an approval; `to` is null until it comes.
export type JobWait = { from: number; to: number | null }

export type JobSpent = { workedMs: number; tokens: number; costUsd: number }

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
  // Only the recipe Auto follows these two.
  kind: JobKind
  wantsReview: boolean
  kindBy: KindBy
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
  // What it had used when the user last told it to go on; its limits count from there.
  granted: JobSpent | null
  // Taken off its working time, everywhere it is counted.
  waits: Array<JobWait>
  // What its reviewers used whose threads are gone. A review counts towards the job's limits like its own work.
  readSpent: Pick<JobSpent, 'tokens' | 'costUsd'> | null
  // Its place among the jobs of its group, lowest first.
  order: number
  phase: JobPhase
  // Why the last start failed; it is not tried again until the user does something.
  startError: string | null
  threadId: string | null
  work: JobWork | null
  // Its agent has no way to write and works in the project folder, where every change is somebody else's.
  isReadOnly: boolean
  move: JobMove | null
  report: JobReport | null
  // The commit its change is counted from. A branch name would move, by a merge or by an agent.
  baseCommit: string | null
  handIn: HandIn | null
  // The one before the last change; it is only shown.
  lastHandIn: HandIn | null
  handInAskedAt: number | null
  // The gate between a hand-in and the user's review. Each result counts only for the files it was made from.
  change: JobChange | null
  check: CheckRun | null
  review: ReviewRun | null
  tries: JobTries
  // A reviewer asked for changes once. Unlike the tries, the user's word does not take it back.
  hadObjection: boolean
  landing: JobLanding | null
  landed: JobLanded | null
  // What the rules found in its change, for the commit they read.
  risk: { commit: string; found: Array<JobRisk> } | null
  // The owner took its merge back, so it never lands by itself again.
  isHeldBack: boolean
  // It began on commits its target does not have, so they would land with it.
  bringsOthers: boolean
  // The owner wrote in its thread after it was finished, so that thread is theirs to push from.
  mayPush: boolean
  // What its agent was asked to merge in. Its change is counted from there once it has.
  nextBase: string | null
  plan: JobPlan | null
  // The agent's own word on what it does now.
  note: { at: number; stage: 'plan' | 'build' | null; text: string } | null
  // Files it is expected to change, as written by whoever planned it.
  touches: Array<string>
  interruptions: number
  facts: JobFacts | null
  source: JobSource | null
  // Who else asked for it, and how much their request may use. Null is the owner.
  request: PromptRequest | null
  // Who wrote its text when that was not the owner, for example an issue's author. An edit does not change it.
  textBy: string | null
  // The files the owner let the check run on, for a job someone else asked for.
  checkYes: { tree: string | null; at: number } | null
  timeline: Array<JobEvent>
  createdAt: number
  startedAt: number | null
  endedAt: number | null
}

type BlockedBy = { count: number; wave: number | null; title: string }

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
  | { kind: 'overLimit'; what: LimitKind; limit: number }
  // The account has used more than the user lets the factory use; `percent` is how much.
  | { kind: 'usageHigh'; percent: number; at: number }
  | { kind: 'starting' }
  | { kind: 'handingIn' }
  | { kind: 'moving' }
  | { kind: 'handedIn' }
  | { kind: 'lookingAtChanges' }
  | { kind: 'checking' }
  | { kind: 'checkWaits'; limit: number }
  | { kind: 'checkAsks'; by: string }
  | { kind: 'reviewing'; by: string }
  | { kind: 'reviewWaits'; at: number | null }
  | { kind: 'planReady' }
  | { kind: 'nothingChanged' }
  | { kind: 'gitFailed'; text: string }
  | { kind: 'checkFailed'; isTimeout: boolean; rounds: number }
  | { kind: 'checkBroken'; text: string }
  | { kind: 'checkOnlyThere' }
  | { kind: 'inputsChanged'; count: number }
  | { kind: 'notCommitted'; what: NotCommitted }
  | { kind: 'filesKeepChanging' }
  | { kind: 'reviewChanges'; count: number; rounds: number }
  | { kind: 'reviewFailed'; text: string }
  | { kind: 'noReviewer'; why: 'gone' | 'canWrite' | 'signedOut'; by: string }
  | { kind: 'stopped' }
  | { kind: 'landing'; target: string }
  | { kind: 'landed'; target: string }
  | { kind: 'landStopped'; problem: LandProblem; target: string }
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
  // Another of its threads goes on while one waits for an answer.
  worksBeside: boolean
}

export type JobRequest =
  | { kind: 'question'; text: string; since: number }
  | { kind: 'approval'; tool: string; since: number }

export type FactoryLimits = { total: number; perProject: number }

export type BoardLayout = (typeof BOARD_LAYOUTS)[number]

export type QueuePlan = {
  wave: number | null
  after: Array<string>
  startAt: number | null
}

export type JobDraft = Pick<
  Job,
  | 'title'
  | 'description'
  | 'images'
  | 'files'
  | 'quote'
  | 'doneWhen'
  | 'projectId'
  | 'recipe'
  | 'kind'
  | 'kindBy'
  | 'wantsReview'
  | 'choice'
  | 'limits'
  | 'source'
  | 'request'
  | 'textBy'
  | 'touches'
>

export type JobEditor = {
  jobId: string | null
  draft: JobDraft
  saved: JobDraft
}

export type PlannedJob = {
  id: string
  isTicked: boolean
  title: string
  description: string
  doneWhen: Array<string>
  wave: number
  files: Array<string>
}

// A goal an agent is splitting into jobs, or has split. Nothing of it is on the board until the user adds it.
export type Breakdown = {
  at: number
  projectId: ProjectId
  goal: string
  threadId: string | null
  problem: string | null
  note: string
  // Null while the planner works.
  jobs: Array<PlannedJob> | null
}
