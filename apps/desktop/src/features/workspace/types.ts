import type { BotSource } from '@/features/bots/types'
import type { ModelChoice } from '@/features/models/types'
import type { ProjectScript } from '@/features/scripts/types'
import type {
  Access,
  AgentKind,
  CliSource,
  MemoryChange,
  PendingStart,
  PickReason,
  PrState,
  ReportStatus,
  SubThreadWorkspace,
  SubagentStatus,
  SyncBackReport,
  ToolEdit,
  TurnTotals
} from '@/lib/ipc'
import type { NO_PROJECT, PROJECT_COLORS, PROJECT_ICONS, SNOOZE_DAYS, SNOOZE_UNITS } from './constants'

export type ProjectId = string & { readonly __brand: 'ProjectId' }

export type ProjectIconId = (typeof PROJECT_ICONS)[number]['id']

export type ProjectColor = (typeof PROJECT_COLORS)[number]

export type ProjectColorId = ProjectColor['id']

export type Project = {
  id: ProjectId
  name: string
  path: string
  // A file in the data dir's project-icons folder; a data URL only until persist.ts manages to write it out.
  image: string | null
  imageCheckedAt: number | null
  pinned: boolean
  lastUsedAt: number | null
  scripts?: Array<ProjectScript>
  // A chosen icon wins over `image`; missing on projects saved before Settings → Projects, like the two below.
  icon?: ProjectIconId | null
  // 1–3 letters or digits; missing derives them from the name.
  initials?: string | null
  // Missing on projects added before colours; they get one hashed from the id.
  color?: ProjectColorId | null
  archived?: boolean
  // When it was hidden from the sidebar's list; missing means shown. For a remote project it is this Mac's choice.
  hiddenAt?: number
  // What a new thread in this project starts with; null follows the last choice and Settings.
  threadDefaults?: ModelChoice | null
  // False when AI suggestions are off for its files; missing is on.
  codeSuggestions?: boolean
  // Set on a remote environment's project, mirrored here and never saved; its id is `<environment>~<remote id>`,
  // its `path` a `moodenv://` root that no local command can open, and `remotePath` the folder on that machine.
  environmentId?: string
  remotePath?: string
  // The environment a new thread here runs on; missing is This Mac.
  lastRunsOn?: string
  // Lets `.env*` files go to an environment's mirror; off unless the user turns it on for this project.
  syncEnvFiles?: boolean
  // Set by the machine that holds a client's mirror of this project (`~/.mood-code/mirrors`).
  mirror?: boolean
  // False when the project opted out of a worktree per new thread; missing is the default, a worktree.
  worktreeByDefault?: boolean
  // It had a worktree once, so an answer that it has no Git repository is not believed.
  hadWorktree?: true
  // Run in a terminal tab after a new worktree is made, e.g. `pnpm install`.
  worktreeSetup?: string
}

// `path` and `root` stay null until the thread's first send creates the worktree.
export type ThreadWorktree = {
  base: string
  branch: string
  path: string | null
  root: string | null
  // Set on one made again after a cleanup: the time of the commit its branch was on then.
  remadeAt?: number
  // The commit its branch was made at. Missing when Mood Code did not make the branch, or made it before it kept this;
  // such a worktree never counts as unused.
  start?: string
  // Nothing was done in it yet, so lists leave it out.
  unused?: true
}

// With `exact` its branch went with it, and both come back as they were.
export type RemovedWorktree = Pick<ThreadWorktree, 'base' | 'branch'> & { exact?: { root: string; start: string } }

export type MadeWorktree = ThreadWorktree & { path: string }

export type PromptImage = { name: string; mediaType: string; dataBase64: string }

// A bot chat prompt that came from outside the owner's composer. `access` caps the turn below the chat's own access;
// `requestId` names the channel request whose reply is posted back when `reply` is set.
export type PromptRequest = {
  source: BotSource
  requestId: string | null
  requester: string | null
  // `ownEvent`: something the owner did on GitHub, such as a push, set off a trigger.
  asker: 'owner' | 'ownEvent' | 'asker' | null
  access: Access
  reference: string | null
  url: string | null
  text: string | null
  trigger: string | null
  reply: boolean
  // The trigger run that sent it, which ends with this prompt's turn.
  runId?: string
  // Who asked in Linear or Slack, where only the id says who somebody is.
  personId?: string
  // Mood Code pushes what comes of it, so the agent does not.
  noPush?: true
}

// Another thread's agent wrote the prompt: a sub-thread's task, a message between threads, or a hand-off.
export type PromptSender = { kind: 'task' | 'message' | 'handoff'; threadId: string; title: string }

// `typed`: the owner sent it. Missing on what Mood Code itself writes, which can work for the owner too.
type PromptBody = { text: string; images: Array<PromptImage>; from?: PromptSender; typed?: true }

// Who a turn works for: the owner, or a request with the most access it gives. Every turn that starts says it, so one
// that cannot tell gets the lowest access instead of the owner's.
export type WorksFor = { by: 'owner'; request?: undefined } | { by?: undefined; request: PromptRequest }

export type Prompt = PromptBody & WorksFor

// `taken` is a file checkpoint from before turn snapshots, kept so older prompts can still be restored.
export type FileSnapshot =
  | { kind: 'turn'; turn: number }
  | { kind: 'taken'; turnId: string }
  | { kind: 'notGitRepo' }
  | { kind: 'none' }

// `messageId` is what the CLI knows the prompt by (rewind and fork point at it); null for prompts sent before
// long-lived CLI sessions.
// `by` and `request` are both missing on prompts saved before turns said who they work for.
export type UserItem = PromptBody & {
  by?: 'owner'
  request?: PromptRequest
  id: string
  kind: 'user'
  messageId: string | null
  fileSnapshot: FileSnapshot
  // A hand-off Mood Code wrote when the thread moved to another agent; shown collapsed.
  handoff?: true
  // Sent to the agent the thread had before a hand-off; the current agent's session does not know it.
  beforeHandoff?: true
  // Came with a session imported from another CLI; Mood Code never sent it, so rewind and fork cannot reach it.
  imported?: true
  // A turn Mood Code started to hand sub-thread results to the agent; the results show as their own items.
  wake?: true
  // Missing on prompts saved before send times were recorded.
  sentAt?: number
  // How the turn this prompt started ended; missing while it runs and on turns saved before it was recorded.
  turn?: TurnRecord
  // What the turn changed in the folder, from its snapshots. The diff of these files stays readable while it is here.
  changes?: TurnTotals
}

export type TurnRecord = { durationMs: number; status: TurnStatus; costUsd: number | null; tokens?: number }

export type ToolItem = {
  id: string
  kind: 'tool'
  toolId: string | null
  name: string
  detail: string
  output: string | null
  isError: boolean
  // What an edit tool changed, and its line counts; missing on other tools and on edits saved before diffs.
  edits?: Array<ToolEdit>
  added?: number
  removed?: number
  // Only set while the app runs; a reload drops it, and a call still running then never finishes.
  startedAt?: number
}

export type ThinkingItem = { id: string; kind: 'thinking'; text: string }

export type AnsweredQuestion = { header: string; question: string }

export type ChatItem =
  | UserItem
  | { id: string; kind: 'assistant'; text: string }
  | ToolItem
  | ThinkingItem
  | { id: string; kind: 'subThread'; subThreadId: string }
  | {
      id: string
      kind: 'notice'
      text: string
      tone: 'info' | 'error'
      action?: NoticeAction
      // Files a turn on an environment could not bring back as they were; `root` is the project folder.
      conflicts?: Array<SyncConflict>
      root?: string
    }
  // A memory curator change, with what Undo needs to put the vault back.
  | { id: string; kind: 'memory'; change: MemoryChange; undone: boolean }
  // `answers` is null when the questions went unanswered.
  | { id: string; kind: 'questions'; questions: Array<AnsweredQuestion>; answers: Array<string> | null }
  // A hand-off waiting to be sent; `sendAt` is set when nobody was watching and it sends on its own.
  | ({ id: string; kind: 'handoff'; text: string; target: string; sendAt: number | null } & Pick<
      UserItem,
      'by' | 'request'
    >)
  | ThreadResultItem
  | ThreadQuestionItem
  | ThreadHandoffItem
  | AutomationProposalItem

// A sub-thread's final reply posted into its parent; `delivered` once the parent's agent got it. The times are missing
// on results saved before sub-threads closed on their own.
export type ThreadResultItem = {
  id: string
  kind: 'threadResult'
  threadId: string
  title: string
  text: string
  status?: ReportStatus
  at?: number
  delivered: boolean
  deliveredAt?: number
  // The project whose question this answers. Gone once the answer was left out because that project closed.
  asks?: Thread['asks']
}

export type ThreadAnswer = { text: string; by: 'user' | 'agent' }

// A sub-thread's question in its parent. `closed` when the sub-thread stopped before anyone answered.
export type ThreadQuestionItem = {
  id: string
  kind: 'threadQuestion'
  threadId: string
  title: string
  question: string
  options: Array<string>
  answer: ThreadAnswer | null
  closed?: true
  delivered: boolean
}

// `targetId` null starts a new thread, whose id `sentTo` holds once the user agreed.
export type ThreadHandoffItem = {
  id: string
  kind: 'threadHandoff'
  targetId: string | null
  title: string
  text: string
  status: 'asking' | 'sent' | 'declined'
  sentTo: string | null
}

// What an agent wants to do with an automation. The texts are what the card showed when it asked; `expired` when the
// app was closed before anyone answered.
export type AutomationProposalItem = {
  id: string
  kind: 'automationProposal'
  action: 'create' | 'update' | 'delete' | 'run'
  name: string
  sentence: string
  // `isExact` shows the text as it is, with hidden characters marked.
  details: Array<{ label: string; text: string; isRisky?: true; isExact?: true; isLong?: true }>
  status: 'asking' | 'allowed' | 'declined' | 'expired'
  scheduleId: string | null
}

export type ThreadReport = { status: ReportStatus; summary: string }

export type SubThreadStatus = SubagentStatus

export type SubThread = {
  id: string
  kind: 'subagent' | 'side'
  title: string
  description: string
  status: SubThreadStatus
  createdAt: number
  // Missing on runs saved before end times were recorded.
  endedAt?: number
  items: Array<ChatItem>
}

export type QueuedPrompt = Prompt & { id: string }

// Set on a thread another thread's agent created with thread_create.
export type ThreadParent = {
  threadId: string
  // 1 for a sub-thread of a thread the user started.
  depth: number
  workspace: SubThreadWorkspace
  reason: PickReason
  // Its first prompt waits in `queue`: for `dependsOn` to complete, then for a free slot.
  waiting?: true
  dependsOn?: Array<string>
  // The dependency that did not complete, so this one never started.
  blockedBy?: { title: string; reason: 'failed' | 'deleted' }
  // The agent's own id for the thread_create call, so its retry finds this thread.
  requestId?: string
  keepOpen?: true
  // Changed files the parent does not have yet; missing is none, or not counted yet.
  unmerged?: number
}

// A run is a thread a schedule started; an improve thread is the hidden one-off turn that proposes new instructions.
export type ScheduleLink = { scheduleId: string; role: 'run' | 'improve' }

export type ThreadHelper = { role: 'review' | 'plan'; jobId: string | null }

// A bot's chats are hidden from the rail and tabs like a schedule run; a worker is a sub-thread of one and keeps the
// channel and person its request came from (`requester` null is the owner). `side` is any chat but the Home chat, and
// `about` the issue, pull request or repository it is for. A `look` is the read-only turn of a look around.
export type ThreadBot =
  | { botId: string; role: 'chat'; side?: true; about?: string }
  | { botId: string; role: 'look' }
  | { botId: string; role: 'worker'; source: BotSource; requester: string | null }

export type TurnStatus = 'done' | 'failed' | 'stopped'

// `itemId` is the chat item the pull request card sits under: null when it was found in a sub-thread. The rest is
// null until gh has answered.
export type LinkedPullRequest = {
  repo: string
  number: number
  url: string
  itemId: string | null
  linkedAt: number
  title: string | null
  state: PrState | null
  author: string | null
  createdAt: string | null
}

export type Thread = {
  id: string
  projectId: ProjectId | null
  scratchPath: string | null
  title: string
  agent: AgentKind
  externalId: string | null
  pendingStart: PendingStart | null
  createdAt: number
  updatedAt: number
  settledAt: number | null
  snoozedUntil: number | null
  pinnedAt: number | null
  archivedAt: number | null
  turnStartedAt: number | null
  lastTurnEndedAt: number | null
  lastTurnDurationMs: number | null
  lastTurnStatus: TurnStatus | null
  choice: ModelChoice | null
  // Attached folders outside the working folder; missing on threads made before attachments.
  extraDirs?: Array<string>
  // Set when the last turn stopped on a usage limit; `resumeAt` when a resume is scheduled.
  limit?: ThreadLimit
  // Set while the thread runs on a fallback chain account instead of its own.
  fallback?: ThreadFallback
  // A fixed working folder that is neither a project nor a scratch folder (a schedule's folder).
  cwd?: string
  schedule?: ScheduleLink
  // Reads for a job and can write nothing. It is in no list; the job opens it.
  helper?: ThreadHelper
  // Answers its parent thread's question about this project, and can only read there. Its own project stays null.
  asks?: { projectId: ProjectId }
  // Missing on threads that never linked one.
  pullRequests?: Array<LinkedPullRequest>
  queue: Array<QueuedPrompt>
  unread: boolean
  items: Array<ChatItem>
  subThreads: Array<SubThread>
  // Set on a thread that runs on a remote environment; mirrored like its project, never saved.
  environmentId?: string
  // A local thread whose turns run on this environment's mirror of the project; missing is This Mac.
  runsOn?: string
  // The thread on each environment that ran this thread's turns there, by environment id.
  computeThreads?: Record<string, string>
  // Set on a thread that works in its own git worktree of the project instead of the project folder.
  worktree?: ThreadWorktree
  // Where it worked until a cleanup removed the worktree; its next turn makes it again. Never beside `worktree`.
  removedWorktree?: RemovedWorktree
  // The `settledAt` a finished sub-thread got when it closed by itself; any other `settledAt` came from somebody.
  autoClosedAt?: number
  parent?: ThreadParent
  // False when a sub-thread's result must not start a turn here; missing is on.
  wakeOnResults?: false
  // What a sub-thread's agent said about the current turn's work; a new turn clears it.
  report?: ThreadReport
  // Its turn was running when Mood Code quit; cleared once the parent was told.
  cutOff?: true
  bot?: ThreadBot
  // Set on a thread imported from another agent CLI's session; its earlier turns are history only.
  imported?: ThreadImport
}

// `resumed` threads continue the CLI session itself (`externalId` is its id); the others start a new one.
export type ThreadImport = { source: CliSource; sessionId: string; resumed: boolean; importedAt: number }

export type NoticeAction = { kind: 'runHere' } | { kind: 'switchBack' } | { kind: 'projectFolder' }

export type SyncConflict = SyncBackReport['conflicts'][number]

// A project id, or the scratch folder of a no-project thread.
export type LocationKey = string

// A remote project's `root` is its `moodenv://` path: files and terminals reach that machine, git and search do not.
export type ActiveLocation = {
  key: LocationKey
  root: string
  name: string
  project: Project | null
  environmentId?: string
  // Set when the location is a thread's worktree: `key` and `root` are its folder, `project` the project it checks out.
  branch?: string
}

export type ThreadBucket = 'active' | 'snoozed' | 'settled' | 'archived'

export type ProjectChoice = ProjectId | typeof NO_PROJECT

export type SnoozeDay = (typeof SNOOZE_DAYS)[number]

export type SnoozeUnit = (typeof SNOOZE_UNITS)[number]['id']

// `time` is local 24-hour `HH:MM`.
export type SnoozePreset = { kind: 'after'; minutes: number } | { kind: 'at'; day: SnoozeDay; time: string }

// One snooze menu entry for a moment: `when` is the clock time shown beside the label.
export type SnoozeChoice = { id: string; preset: SnoozePreset; label: string; when: string; until: number }

export type ThreadLimit = { hitAt: number; resetsAt: number | null; resumeAt: number | null }

// `home` is the choice before the first switch; `limits` the reset time of each account the thread left at a limit.
export type ThreadFallback = { home: ModelChoice; homeAgent: AgentKind; limits: Record<string, number | null> }
