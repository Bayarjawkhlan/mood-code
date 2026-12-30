import { Channel, invoke } from '@tauri-apps/api/core'
import { emit, listen } from '@tauri-apps/api/event'
import type { EventCallback } from '@tauri-apps/api/event'
import { homeDir } from '@tauri-apps/api/path'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import type {
  Command,
  DatabaseQuery,
  DatabaseRows,
  DatabaseTable,
  FileExpected,
  FileTransferMode,
  Outcome,
  PushEvent,
  PushTarget,
  Event as RemoteEvent
} from '@mood-code/protocol'
import type { PomodoroMessage, PomodoroShared } from '@/features/pomodoro/types'
import type { Settings } from '@/features/settings/types'
import type { KeyOverrides } from '@/features/shortcuts/types'

// Events Rust sends to one window (`emit_to`) reach a plain `listen` in every window, so those are heard here.
const listenHere = <T>(event: string, handler: EventCallback<T>) => getCurrentWebviewWindow().listen<T>(event, handler)

type UpdatesMode = 'ready' | 'development' | 'unconfigured'
export type AppAbout = { version: string; tauriVersion: string; webviewVersion: string | null; updates: UpdatesMode }
// `date` is the release's RFC 3339 `pub_date` from latest.json.
export type UpdateInfo = { version: string; currentVersion: string; notes: string | null; date: string | null }
export type IdeReveal = { path: string; line: number | null; column: number | null }
export type UpdateProgress = { downloaded: number; total: number | null }

export type NotificationPermission = 'granted' | 'denied' | 'unknown'

export type OsPermissionId =
  | 'microphone'
  | 'camera'
  | 'screenRecording'
  | 'accessibility'
  | 'filesAndFolders'
  | 'fullDiskAccess'
  | 'automation'
  | 'localNetwork'
  | 'firewall'
  | 'developerMode'
  | 'screenCapture'
  | 'kvm'

export type OsPermission = {
  id: OsPermissionId
  status: 'granted' | 'notGranted' | 'notAsked' | 'unknown'
  canRequest: boolean
}

export type DirEntry = { name: string; path: string; isDir: boolean; isIgnored: boolean }
export type TextFormat = {
  // UTF-16 always has its byte order mark.
  encoding: 'utf8' | 'utf8Bom' | 'utf16Le' | 'utf16Be'
  // `mixed` is anything but all \n or all \r\n; a save then keeps the ending of every line that did not change.
  lineEnding: 'lf' | 'crlf' | 'mixed'
}
// `text` always has \n endings and no byte order mark. `version` changes with any byte of the file.
export type TextFile = { text: string; format: TextFormat; version: string }
export type FileRead =
  | ({ type: 'text' } & TextFile)
  // The first part of a file that is too large to open whole.
  | ({ type: 'start'; size: number } & TextFile)
  | { type: 'tooLarge'; size: number }
  | { type: 'binary' }
  | { type: 'unknownEncoding' }
  | { type: 'notAFile' }
  | { type: 'missing' }
// Null where no `.editorconfig` says anything about the file.
export type EditorConfig = {
  indentStyle: 'space' | 'tab' | null
  indentSize: number | null
  tabWidth: number | null
  lineEnding: 'lf' | 'crlf' | null
  finalNewline: boolean | null
  trimTrailingSpaces: boolean | null
  maxLineLength: number | null
}

// Unsaved text kept over a restart. `savedText` is what the edits started from, null when it is not known.
export type EditorDraft = {
  id: string
  text: string
  savedText: string | null
  format: TextFormat
  savedFormat: TextFormat
  version: string | null
}
export type ExpectedFile = { type: 'any' } | { type: 'missing' } | { type: 'version'; version: string }
export type FileWrite = { type: 'written'; version: string } | { type: 'changed' }
export type ResolvedPath = { path: string; isDir: boolean }

// `title` is an HTML page's `<title>`; `text` is sent for Markdown files only.
export type PreviewInfo = {
  size: number
  isTooLarge: boolean
  // It is on another computer and waits for `previewLoad`.
  needsLoad: boolean
  modifiedMs: number
  title: string | null
  text: string | null
}
// `to` equals `from` when a move had nothing to do: the item was already in that folder.
export type MovedPath = { from: string; to: string }
// `path` is relative to the project folder, with `/` separators.
export type FoundIcon = { path: string; dataUrl: string }

// `code` is git's two-column status, index then work tree: 'M ', ' M', 'MM', '??'.
export type GitFile = { path: string; code: string }
// `problem` is set when Git could not tell; `isRepo` false then does not mean there is no repository.
export type GitStatus = { isRepo: boolean; problem: string | null; branch: string | null; files: Array<GitFile> }
// `base` null: the repo has no remote, so the numbers are the uncommitted changes.
export type GitDiffSummary = { base: string | null; added: number; removed: number; files: number }
export type GitBranch = {
  name: string
  isRemote: boolean
  isCurrent: boolean
  upstream: string | null
  ahead: number
  behind: number
  committedAt: number
  // The checkout that has the branch, when one does: the repository's own folder or one of its worktrees.
  worktreePath: string | null
}
// `defaultBranch`: what the remote's HEAD points at, else a local main or master.
export type GitBranches = { current: string | null; defaultBranch: string | null; branches: Array<GitBranch> }
export type GitFileVersions = { original: string | null; modified: TextFile | null }
// Why Git has no lines to show or stage for a file. `changed` is an index that moved on meanwhile.
export type NoGitLines =
  | 'notRepo'
  | 'link'
  | 'submodule'
  | 'filter'
  | 'binary'
  | 'encoding'
  | 'tooLarge'
  | 'conflict'
  | 'changed'
// `text` is null when its id was among the known ones.
export type GitBlob = { id: string; text: string | null }
// `root` is the top folder of the repository and the names are relative to it; `headName` differs after a staged rename.
export type GitFileBase =
  | {
      type: 'known'
      root: string
      name: string
      headName: string
      commit: string | null
      head: GitBlob | null
      index: GitBlob | null
    }
  | { type: 'none'; reason: NoGitLines }
type GitStageOutcome = { type: 'staged' } | { type: 'refused'; reason: NoGitLines }
// Times are in seconds. `parent` is null for a line that came with the file.
export type GitBlamedCommit = {
  id: string
  author: string
  mail: string
  time: number
  summary: string
  name: string
  parent: string | null
  parentName: string | null
}
// Lines count from 1; `commit` is a place in `commits`.
export type GitBlame = {
  commits: Array<GitBlamedCommit>
  lines: Array<{ line: number; count: number; commit: number }>
}
// `name` is null where the commit deleted the file, `parentName` where it added it. `line` is set for some lines only.
export type GitHistoryEntry = Omit<GitBlamedCommit, 'name'> & { name: string | null; line: number | null }
type GitHistory = { entries: Array<GitHistoryEntry>; hasMore: boolean }
type GitFileThen = { commit: string; text: string | null }
export type GitConflictKind = 'bothChanged' | 'deletedByUs' | 'deletedByThem' | 'other'
// `count` is null when there is no text to read. `hasMarkers` also sees what is left of a conflict edited by hand.
export type GitConflictFile = {
  path: string
  kind: GitConflictKind
  markerSize: number
  count: number | null
  hasMarkers: boolean
  isBinary: boolean
  isOnDisk: boolean
}
export type GitConflicts = {
  sides: { ours: string | null; theirs: string | null }
  files: Array<GitConflictFile>
}

export type GitMergeKind = 'merge' | 'rebase' | 'cherryPick' | 'revert'

// `open` and `solved` count files of the whole repository, also those outside the open folder.
export type GitUnfinished = {
  kind: GitMergeKind
  sides: GitConflicts['sides']
  open: number
  openHere: number
  solved: number
}
// What `gitDiscardUndo` needs to put a file back.
export type GitDiscarded = { path: string; before: unknown; after: string | null }
// With a `problem`, discarding stopped, and `items` are the files that could not be put back after it.
export type GitDiscardOutcome = { items: Array<GitDiscarded>; problem: string | null }
export type GitLeftAlone = { path: string; text: string | null }
export type GitCommitResult = { hash: string; summary: string }

// `path` is the project's folder inside the worktree; `root` the worktree itself (they differ for a subfolder project).
export type WorktreeOptions = {
  location: string
  fromRemote: boolean
  keepMainUpToDate: boolean
  // The remote's version is used only while it has every commit of the local branch.
  keepsLocal?: boolean
  // Notes how the project is before the agent starts, for the end of a bot's run.
  forBot?: boolean
  // Copies none of the owner's ignored files into the worktree.
  leavesPrivate?: boolean
}

export type PrOptions = {
  draft: boolean
  useTemplate: boolean
  // The commit message agent writes the title and description; null takes them from the template or the commits.
  describeWith: { account: InstanceRef; model: string | null } | null
  leaveOutCredits: boolean
  // A line at the end of the description, and the title when nothing else gives one.
  mention: { title: string; line: string } | null
}

// `start` is the commit the new branch was made at.
export type CreatedWorktree = { path: string; root: string; branch: string; start: string; copied: Array<string> }

// `worktree` is null when the commit it started from is gone.
export type BroughtBackWorktree = { worktree: CreatedWorktree | null; branchTaken: boolean; folderTaken: boolean }

// Files git ignores that only the worktree has. Not `complete` means the check hit a limit, so there may be more.
export type IgnoredFiles = { count: number; complete: boolean }

export type WorktreeTips = { branch: string | null; base: string | null }

export type WorktreeState = {
  exists: boolean
  uncommitted: number
  // Null without a base, and when Git could not compare the two.
  unmerged: number | null
  ignored: IgnoredFiles
  // The branch that is checked out, which can be another one than the worktree was made for; null when detached.
  head: string | null
  // Commits no branch or tag has; `named` holds the newest.
  loose: { count: number; named: Array<{ commit: string; summary: string }> }
  tips: WorktreeTips
}

export type WorktreeMergeResult = { base: string; commit: string }

// `base` is what the sub-thread's branch merges into: the parent's branch, or its commit on a detached HEAD.
export type SubWorktree = CreatedWorktree & { base: string }

export type MergedIntoParent = { files: number }

export type SubThreadWorkspace = 'own' | 'shared'

// Mirrors `orchestration::policy`.
export type ProviderReason =
  | { kind: 'parent' }
  | { kind: 'namedInPrompt'; word: string }
  | { kind: 'otherProvidersAllowed' }

export type AccountReason =
  | { kind: 'onlyAccount' }
  | { kind: 'mostRoom'; fiveHourLeft: number | null; weeklyLeft: number | null }

export type PickReason = { provider: ProviderReason; account: AccountReason }

export type SubThreadPlanRequest = {
  parentInstanceId: string
  parentKind: AgentKind
  parentAccess: Access
  parentDepth: number
  running: number
  limits: { maxRunning: number; maxDepth: number; otherProviders: boolean }
  workspace: SubThreadWorkspace
  hint: string | null
  latestPrompt: string
  accounts: Array<{ instanceId: string; kind: AgentKind; windows: Array<UsageWindow> }>
  dependsOn: Array<SubThreadDependency>
  now: number
}

export type DependencyState = 'completed' | 'pending' | 'failed'

type SubThreadDependency = { threadId: string; title: string; own: boolean; state: DependencyState }

export type SubThreadPlan =
  | {
      type: 'start'
      instanceId: string
      kind: AgentKind
      reason: PickReason
      access: Access
      depth: number
      queued: boolean
      waitsOn: Array<string>
    }
  | { type: 'refused'; reason: string }

type SubThreadOutcome = 'done' | 'failed' | 'stopped'

export type SubThreadResultRequest = {
  threadId: string
  title: string
  outcome: SubThreadOutcome
  report: { status: ReportStatus; summary: string } | null
  cutOff: boolean
  reply: string | null
  parentRunning: boolean
  wake: boolean
}

type SubThreadWake = 'now' | 'afterTurn' | 'off'

export type ReportStatus = 'completed' | 'failed' | 'blocked'

export type SubThreadResultPost = { text: string; wake: SubThreadWake; status: ReportStatus }

export type CoordinatorApprovalQuery = {
  parentId: string
  threadId: string
  requestId: string
  coordinator: { enabled: boolean; requester: string | null }
}

export type CoordinatorApprovalView = { exact: string | null; refusal: string | null }

export type CoordinatorApprovalVerdict =
  | { type: 'answered'; exact: string | null }
  | { type: 'gone' }
  | { type: 'refused'; reason: string }

export type ThreadToolsCheck = { version: string; tools: Array<string> }

export type AutomationToolName =
  | 'automation_list'
  | 'automation_create'
  | 'automation_update'
  | 'automation_run'
  | 'automation_delete'
  | 'automation_history'

export type JobToolName = 'job_hand_in' | 'job_update' | 'job_list' | 'job_create' | 'job_review' | 'job_plan'

export type CheckInput = {
  path: string
  why: 'script' | 'config' | 'named' | 'testDeleted' | 'testSkipped'
  detail: string | null
}

export type JobChanges = {
  tree: string
  // Null while something is not committed.
  commit: string | null
  // A commit with these files, for the check and the reviewer; it may be on no branch. Null for a live look.
  snapshot: string | null
  added: number
  removed: number
  fileCount: number
  files: Array<{ path: string; added: number | null; removed: number | null }>
  inputs: Array<CheckInput>
  // New files too large to be looked at.
  skipped: Array<string>
}

export type JobReading = 'committed' | 'folder' | 'live'

export type GitOperation = 'merge' | 'rebase' | 'cherryPick' | 'revert' | 'bisect' | 'other'

export type JobCommitted =
  | { kind: 'done'; commit: string; tree: string }
  | { kind: 'hookFailed'; output: string }
  | { kind: 'unfinished'; operation: GitOperation }
  | { kind: 'otherBranch'; branch: string | null }
  | { kind: 'tooLarge'; paths: Array<string> }

// The check runs in a clean copy of the commit; `base` is a branch and its commit, `owner` the user's own checkout.
export type CheckedCommit = {
  commit: string
  base: [string, string] | null
  owner: string
  // A failure is not tried again in the folder itself.
  isAlone: boolean
}

// What keeps a branch from moving while it is checked out.
export type LandObstacle =
  | { kind: 'changes'; folder: string; paths: Array<string>; count: number }
  | { kind: 'operation'; folder: string; operation: GitOperation }
  | { kind: 'locked' | 'sparse' | 'severalCheckouts'; folder: string }
  | { kind: 'inTheWay' | 'submodule' | 'sameName'; folder: string; paths: Array<string> }

// Commits the work holds that are not the job's: the remote has them, or the branch a landing branch began on.
export type LandOthers = { name: string; count: number; tip: string; canForward: boolean; isOnBase: boolean }

export type LandLook = {
  target: string | null
  commit: string | null
  tree: string | null
  uncommitted: number | null
  behind: number
  ahead: number
  conflicts: Array<string>
  isLanded: boolean
  isStartCurrent: boolean
  foreign: number
  others: LandOthers | null
  checkout: string | null
  obstacle: LandObstacle | null
}

export type LandUpdated =
  | { kind: 'done'; commit: string; tree: string }
  | { kind: 'conflict'; files: Array<string> }
  | { kind: 'hookFailed'; output: string }

export type LandMoved =
  | { kind: 'done' | 'already'; commit: string }
  | { kind: 'elsewhere'; commit: string | null }
  | { kind: 'blocked'; obstacle: LandObstacle }
  | { kind: 'left'; folder: string; paths: Array<string> }

export type LandRecovered =
  | { kind: 'done'; commit: string }
  // `restored` names files that were put back to what they were before the move.
  | { kind: 'nothing'; restored: Array<string> }
  | { kind: 'blocked'; obstacle: LandObstacle }
  | { kind: 'left'; folder: string; paths: Array<string>; restored: Array<string> }

export type LandUndone =
  | { kind: 'done' | 'elsewhere' }
  | { kind: 'pushed'; remote: string }
  | { kind: 'blocked'; obstacle: LandObstacle }
  | { kind: 'left'; folder: string; paths: Array<string> }

export const RISK_RULES = [
  'secret',
  'agentRules',
  'ci',
  'auth',
  'payment',
  'migration',
  'dependencies',
  'buildConfig',
  'deletion',
  'submodule',
  'fileMode',
  'unknownKind',
  'size'
] as const

type RiskRule = (typeof RISK_RULES)[number]

export type JobRisk = { rule: RiskRule; path: string | null; count: number }

export type JobCommitLine = { commit: string; summary: string; author: string; at: number }

export type JobReviewPlace = {
  diff: { path: string; isCut: boolean } | null
  folder: string | null
  attached: Array<string>
}

export type JobCheckResult = {
  // `onlyThere`: it fails in the clean copy and passes in the agent's folder.
  outcome: 'passed' | 'failed' | 'timedOut' | 'stopped' | 'onlyThere'
  code: number | null
  output: string
  isCut: boolean
  durationMs: number
}

export type CheckSuggestion = { command: string; from: string }

export type BotToolName =
  | 'bot_trigger_create'
  | 'bot_trigger_update'
  | 'bot_trigger_delete'
  | 'bot_trigger_list'
  | 'bot_item_add'
  | 'bot_item_update'
  | 'bot_item_list'
  | 'bot_suggest'

type ThreadToolName =
  | 'thread_create'
  | 'thread_send'
  | 'thread_read'
  | 'thread_wait'
  | 'thread_list'
  | 'thread_report'
  | 'thread_ask'
  | 'thread_reply'
  | 'thread_stop'
  | 'thread_approve'
  | 'thread_handoff'
  | 'project_ask'
  | BotToolName
  | AutomationToolName
  | JobToolName

export type ThreadToolCall = { callId: number; threadId: string; tool: ThreadToolName; args: unknown }

export type ThreadToolReply = { text: string; isError: boolean }

export type WorktreeEntry = {
  path: string
  branch: string | null
  missing: boolean
  merged: boolean
  uncommitted: number
  // Commits that exist on no remote and not in the default branch.
  unpushed: number
  ignored: IgnoredFiles
  // Null when the list was asked for without sizes.
  size: number | null
}

// `merged` also needs the branch merged into the default one, `pushed` that no commit exists only here.
// `unused` asks for the most, that nothing at all was done there, and takes the branch too.
export type WorktreeCleanupRule = 'clean' | 'merged' | 'pushed' | { unused: { branch: string; start: string } }

export type WorktreeUsage =
  | { kind: 'unused' }
  | { kind: 'used'; by: string }
  // Neither on disk nor known to git.
  | { kind: 'gone'; branchKept: boolean }

export type WorktreeCleanup =
  | { kind: 'removed' | 'missing' | 'uncommitted' | 'notMerged' | 'unpushed' }
  | { kind: 'ignoredFiles'; ignored: IgnoredFiles }
  // Removed, but its branch got a commit meanwhile and stays.
  | { kind: 'branchKept' }
  | Exclude<WorktreeUsage, { kind: 'unused' }>

// `added` and `removed` are null for binary files.
type GitFileStat = { path: string; added: number | null; removed: number | null }
// `remote` is where a push without an upstream goes.
export type GitChangeStats = { files: Array<GitFileStat>; remote: string | null }
// `patch` starts at the first hunk; null for a binary file.
export type GitFilePatch = { patch: string | null; binary: boolean; truncated: boolean }
export type GitPushResult = { branch: string; remote: string; setUpstream: boolean }
export type GhStatus = { installed: boolean; authenticated: boolean }

export type GitMissingReason = 'notFound' | 'commandLineTools' | 'broken'
export type GitTool =
  | { type: 'ready'; version: string; path: string }
  | { type: 'missing'; reason: GitMissingReason; detail: string | null; homebrew: boolean }
export type ScmProvider = 'github' | 'gitlab' | 'forgejo' | 'azureDevops'
type ScmState =
  | { type: 'missing' }
  | { type: 'signedOut' }
  | { type: 'signedIn'; account: string | null }
  | { type: 'needsSetup'; detail: string }
  | { type: 'unknown'; detail: string }
// `install` and `signIn` are shell commands for a terminal tab; `install` is null when there is nothing to run.
export type ScmProviderStatus = {
  provider: ScmProvider
  version: string | null
  path: string | null
  state: ScmState
  install: string | null
  signIn: string
}

export type SimPlatform = 'ios' | 'android'
export type SimDeviceState = 'shutdown' | 'booting' | 'booted' | 'shuttingDown' | 'unknown'
export type SimDeviceKind = 'phone' | 'tablet' | 'watch' | 'tv' | 'headset'
// `id` is the iOS UDID or the Android AVD name; `runtime` is "iOS 27.0" or "API 35".
export type SimDevice = {
  platform: SimPlatform
  id: string
  name: string
  runtime: string | null
  state: SimDeviceState
  kind: SimDeviceKind
  // Taps and typing work on it; the others can only be watched.
  takesInput: boolean
}
export type IosMissingReason = 'noDeveloperTools' | 'commandLineToolsOnly' | 'broken'
type IosTool =
  | { type: 'ready'; xcode: string | null; developerDir: string }
  | { type: 'missing'; reason: IosMissingReason; detail: string | null }
  | { type: 'unsupported' }
// `install` is a shell command for a terminal tab, null without Homebrew.
type AndroidTool =
  | { type: 'ready'; sdk: string | null; emulatorVersion: string | null; adb: boolean; adbVersion: string | null }
  | { type: 'missing'; install: string | null }
export type SimulatorTools = { ios: IosTool; android: AndroidTool; homebrew: boolean }
export type SimOpenOutcome = 'opened' | 'openedInDeviceHub' | 'alreadyRunning'
// The pinned agent-device release the simulator tools run; `installed` is false until a first tool call downloads it.
export type SimulatorEngine = { name: string; version: string; installed: boolean }

export type IssueState = 'open' | 'completed' | 'notPlanned'
export type IssueSort = 'newest' | 'oldest' | 'updated' | 'comments'
export type IssueStateFilter = 'open' | 'closed' | 'all'
// `color` is a hex code without the leading #.
export type IssueLabel = { name: string; color: string }
// Times are ISO 8601 strings.
export type IssueSummary = {
  number: number
  title: string
  state: IssueState
  url: string
  updatedAt: string
  author: string | null
  comments: number
  labels: Array<IssueLabel>
}
export type IssuePage = { issues: Array<IssueSummary>; total: number; nextCursor: string | null }
export type IssueQuery = {
  search: string
  sort: IssueSort
  state: IssueStateFilter
  assignedToMe: boolean
  createdByMe: boolean
  labels: Array<string>
  after: string | null
}
type IssueComment = { author: string | null; body: string; createdAt: string; url: string }
export type IssueDetail = {
  isOwn: boolean
  number: number
  title: string
  state: IssueState
  url: string
  createdAt: string
  updatedAt: string
  author: string | null
  labels: Array<IssueLabel>
  assignees: Array<string>
  body: string
  comments: Array<IssueComment>
}

export type ConnectionService = 'linear' | 'slack'
// Rust never sends a key back. Times are Unix ms.
export type ConnectionStatus = {
  service: ConnectionService
  account: { name: string; workspace: string }
  lastContactAt: number | null
  refusedAt: number | null
  waitsUntil: number | null
  problem: string | null
}

export type SuggestionProvider =
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'mistral'
  | 'ollama'
  | 'openaiCompatible'
  | 'anthropicCompatible'
// `address` counts only for Ollama and the two compatible ones; null is the usual one, which only Ollama has.
export type SuggestionSetup = {
  provider: SuggestionProvider
  address: string | null
  model: string
  effort: string | null
}
// Only for providers with a saved key. `origin` is the address the key may go to.
export type SuggestionKey = { provider: SuggestionProvider; origin: string }
export type SuggestionFailure =
  | { type: 'noKey' }
  | { type: 'keyUnreadable'; message: string }
  | { type: 'keyRefused'; message: string | null }
  | { type: 'notFound'; message: string | null }
  | { type: 'tooMany'; message: string | null }
  | { type: 'noContact'; message: string }
  | { type: 'timedOut' }
  | { type: 'refused'; message: string }
export type SuggestionHeldBack = 'file' | 'secret' | 'project'
export type SuggestionAnswer =
  | { type: 'text'; text: string; ms: number }
  | { type: 'nothing'; ms: number }
  | { type: 'heldBack'; why: SuggestionHeldBack }
  | { type: 'cancelled' }
  | { type: 'failed'; failure: SuggestionFailure }
export type SuggestionModels =
  | { type: 'models'; models: Array<string> }
  | { type: 'failed'; failure: SuggestionFailure }
export type SuggestionQuestion = {
  setup: SuggestionSetup
  path: string
  before: string
  after: string
  // Folders of projects with suggestions off, for a file outside every known folder: it may be in a worktree of one.
  offFolders: Array<string>
}

export type LinearTeam = { id: string; key: string; name: string }
export type LinearStatusFilter = 'active' | 'backlog' | 'closed' | 'all'
export type LinearQuery = {
  teamId: string
  search: string
  status: LinearStatusFilter
  assignedToMe: boolean
  createdByMe: boolean
  after: string | null
}
// `body` is empty in a list; `linearIssuesRead` fills it. `state` is the team's own name for its `stateType`.
export type LinearIssue = {
  id: string
  key: string
  title: string
  url: string
  updatedAt: string
  state: string
  stateType: string
  author: string | null
  isOwn: boolean
  labels: Array<IssueLabel>
  body: string
}
export type LinearPage = { issues: Array<LinearIssue>; nextCursor: string | null; leftOut: number }

export type PrState = 'open' | 'draft' | 'merged' | 'closed'
export type PrSort = 'updated' | 'created' | 'comments'
export type PrView = 'mine' | 'reviewRequested' | 'allOpen' | 'closed' | 'all'
export type PrStateFilter = 'all' | 'open' | 'draft' | 'merged' | 'closed'
export type ChecksState = 'passing' | 'failing' | 'pending'
export type ReviewDecision = 'approved' | 'changesRequested' | 'required'
export type PrQuery = {
  repos: Array<string>
  search: string
  sort: PrSort
  view: PrView
  state: PrStateFilter
  after: string | null
}
export type PrSummary = {
  repo: string
  number: number
  title: string
  state: PrState
  url: string
  createdAt: string
  updatedAt: string
  author: string | null
  headRef: string
  baseRef: string
  comments: number
  labels: Array<IssueLabel>
  checks: ChecksState | null
  review: ReviewDecision | null
}
export type PrPage = { pullRequests: Array<PrSummary>; total: number; nextCursor: string | null; viewer: string }
export type CheckState = 'pending' | 'passed' | 'failed' | 'skipped' | 'neutral' | 'cancelled'
// `runId` is the GitHub Actions run, the only kind gh can re-run.
export type PrCheck = {
  name: string
  workflow: string | null
  state: CheckState
  url: string | null
  runId: number | null
}
export type ReviewState = 'requested' | 'approved' | 'changesRequested' | 'commented' | 'dismissed'
type PrReviewer = { login: string; state: ReviewState }
export type TimelineEntry =
  | { type: 'opened'; at: string; author: string | null }
  | { type: 'commit'; at: string; oid: string; headline: string; author: string | null }
  | { type: 'comment'; at: string; author: string | null; body: string; url: string | null }
  | { type: 'review'; at: string; author: string | null; state: ReviewState; body: string }
  | { type: 'merged'; at: string; author: string | null }
  | { type: 'closed'; at: string }
type MergeOptions = {
  squash: boolean
  merge: boolean
  rebase: boolean
  deleteBranch: boolean
  canMerge: boolean
}
export type PrDetail = {
  repo: string
  number: number
  title: string
  state: PrState
  url: string
  author: string | null
  createdAt: string
  updatedAt: string
  baseRef: string
  headRef: string
  baseOid: string
  headOid: string
  additions: number
  deletions: number
  changedFiles: number
  body: string
  labels: Array<IssueLabel>
  reviewers: Array<PrReviewer>
  checks: Array<PrCheck>
  review: ReviewDecision | null
  timeline: Array<TimelineEntry>
  merge: MergeOptions
  viewer: string
}
export type PrFileStatus = 'added' | 'removed' | 'modified' | 'renamed'
export type PrFile = {
  path: string
  previousPath: string | null
  status: PrFileStatus
  additions: number
  deletions: number
  // GitHub leaves it out for binary and very large files.
  patch: string | null
}
export type PrFiles = { mergeBase: string; files: Array<PrFile> }
export type PrRef = { repo: string; number: number }
export type PrBrief = {
  repo: string
  number: number
  title: string
  state: PrState
  url: string
  createdAt: string
  author: string | null
}
export type MergeMethod = 'squash' | 'merge' | 'rebase'
// `side` is GitHub's: LEFT is the base version, RIGHT the head. Lines are 1-based and inclusive.
export type PrReviewComment = { path: string; side: 'LEFT' | 'RIGHT'; startLine: number; line: number; body: string }
export type PrAction =
  | { type: 'merge'; method: MergeMethod; deleteBranch: boolean; leaveOutCredits: boolean }
  | { type: 'close' }
  | { type: 'reopen' }
  | { type: 'ready' }
  | { type: 'draft' }
  | { type: 'comment'; body: string }
  | { type: 'approve'; body: string }
  | { type: 'requestChanges'; body: string }
  | { type: 'editReviewers'; add: Array<string>; remove: Array<string> }
  | { type: 'editLabels'; add: Array<string>; remove: Array<string> }
  | { type: 'updateBranch' }
  | { type: 'checkout' }
  | { type: 'rerunFailed'; runIds: Array<number> }
  | { type: 'review'; commitId: string; body: string; comments: Array<PrReviewComment> }

export type AgentKind =
  | 'claude'
  | 'codex'
  | 'opencode'
  | 'gemini'
  | 'muse'
  | 'cursor'
  | 'qwen'
  | 'minimax'
  | 'grok'
  | 'kiro'
  | 'kimi'
  | 'cline'
  | 'pi'
  | 'ollama'
  | 'custom'
export type Access = 'supervised' | 'autoEdits' | 'auto' | 'full'
export type ApprovalKind = 'command' | 'fileChange' | 'tool'
export type ApprovalDecision = 'once' | 'session' | 'deny'
type QuestionOption = { label: string; description: string }
export type QuestionPrompt = { question: string; header: string; options: Array<QuestionOption>; multiSelect: boolean }

export type AgentEvent =
  | { type: 'started'; sessionId: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; detail: string }
  | { type: 'toolResult'; output: string; isError: boolean }
  | { type: 'notice'; message: string }
  | { type: 'error'; message: string }
  | { type: 'done'; ok: boolean; costUsd: number | null }

export type RunRequest = {
  runId: string
  agent: AgentKind
  cwd: string
  prompt: string
  resumeId: string | null
  model: string | null
  access: Access
}

// What session, catalog and usage calls take. `configDir` null is the CLI's default folder; any other value must be
// passed back exactly as returned (the CLIs hash the string). Refs without `instanceId` (saved before instances)
// resolve to the instance with the same kind and folder.
export type InstanceRef = { provider: AgentKind; configDir: string | null; instanceId?: string | null }
export type AccountRef = InstanceRef

// What a kind's threads can do; the UI hides an operation its kind cannot do.
export type ProviderCapabilities = {
  fork: boolean
  rewind: boolean
  sideQuestion: boolean
  images: boolean
  effort: boolean
  fast: boolean
  ultracode: boolean
  moveSession: boolean
  usage: boolean
  allowForSession: boolean
  // False when nothing keeps the agent from reading any file on this Mac in a turn for someone else.
  limitsReads: boolean
}

export type ProviderKindInfo = {
  kind: AgentKind
  label: string
  program: string
  installHint: string
  // The variable a custom config folder sets, e.g. CLAUDE_CONFIG_DIR.
  configEnv: string
  defaultConfigDir: string | null
  capabilities: ProviderCapabilities
}

// `value` is null for a secret; its value lives in the macOS keychain.
type ProviderEnvVar = { name: string; value: string | null; secret: boolean }
// For a secret, `value` null keeps the value already saved.
export type ProviderEnvVarInput = { name: string; value: string | null; secret: boolean }

type CustomModel = { id: string; displayName: string }
// `order` lists model ids in the owner's order; models missing from it follow in the CLI's order.
export type ModelPrefs = {
  favorites: Array<string>
  order: Array<string>
  hidden: Array<string>
  custom: Array<CustomModel>
}

export type ProviderInstance = {
  // `<kind>:default`, `<kind>:<config folder>` (migrated accounts, same id as before) or `<kind>:<uuid>`.
  id: string
  kind: AgentKind
  displayName: string
  color: string | null
  enabled: boolean
  // Null runs the kind's program from PATH.
  binaryPath: string | null
  configDir: string | null
  launchArgs: Array<string>
  env: Array<ProviderEnvVar>
  models: ModelPrefs
  usageAccess: boolean
  // Custom agents only: a CUSTOM_AGENT_ICONS id or an uploaded image's data URL.
  icon?: string | null
  // Ollama only: the server's address; null or missing is http://localhost:11434.
  baseUrl?: string | null
}

export type ProviderInstanceDraft = {
  kind: AgentKind
  displayName: string
  color: string | null
  enabled: boolean
  binaryPath: string | null
  configDir: string | null
  launchArgs: Array<string>
  usageAccess: boolean
  icon?: string | null
  baseUrl?: string | null
}

export type ProviderInstanceState = 'authenticated' | 'notSignedIn' | 'notInstalled' | 'disabled'

export type ProviderInstanceStatus = {
  id: string
  state: ProviderInstanceState
  // The resolved binary, or null when it is not installed.
  binary: string | null
  version: string | null
  signedIn: boolean
  email: string | null
  plan: string | null
  // A shell command to run in a terminal tab; null when signed in.
  signInCommand: string | null
  // A shell command that signs out without a browser; null when signed out or the CLI has none.
  signOutCommand: string | null
  installHint: string
  // Unix milliseconds.
  checkedAt: number
  // Ollama instances only: what its server says. `signInCommand` then holds the command for the next setup step.
  ollama?: OllamaStatus | null
  update?: CliUpdate | null
}

export type CliInstallMethod =
  | { type: 'homebrew'; name: string; cask: boolean }
  | { type: 'npm'; package: string }
  | { type: 'pnpm'; package: string }
  | { type: 'bun'; package: string }
  | { type: 'claudeNative' }
  | { type: 'uv'; tool: string }
  | { type: 'unknown' }

export type CliUpdate = {
  latest: string
  method: CliInstallMethod
  command: string
  // False for an unknown install: `command` is only a suggestion to copy.
  runnable: boolean
  skipped: boolean
}

type OllamaSetup = 'notInstalled' | 'notRunning' | 'noModels' | 'ready'

export type OllamaStatus = {
  setup: OllamaSetup
  baseUrl: string
  version: string | null
  models: number
  // The smallest context window of the models loaded now; null when none is loaded.
  contextLength: number | null
  minContext: number
  nextCommand: string | null
  installHint: string
}

export type UsageWindow = (
  | { kind: 'fiveHour' }
  | { kind: 'weekly' }
  | { kind: 'weeklyModel'; label: string }
  | { kind: 'other'; label: string }
) & {
  usedFraction: number
  // Unix milliseconds.
  resetsAt: number | null
}

type Usage = { windows: Array<UsageWindow>; fetchedAt: number; source: 'api' | 'cli' }

export type UsageRead =
  | { type: 'fresh'; usage: Usage }
  | { type: 'notSignedIn' }
  | { type: 'tokenExpired' }
  | { type: 'keychainDenied' }

export type UsageRange = '24h' | '7d' | '30d' | '90d'

// `input` is the uncached input; `cacheWrite1h` is the part of `cacheWrite` kept for an hour.
export type UsageTokens = { input: number; cacheWrite: number; cacheWrite1h: number; cacheRead: number; output: number }

// USD. `savings` is what the cache reads would have cost as plain input.
export type UsageCost = { input: number; cacheWrite: number; cacheRead: number; output: number; savings: number }

// `cost` covers only priced models; `unpriced` counts the processed tokens of models with no price.
export type UsageTotals = { tokens: UsageTokens; cost: UsageCost; unpriced: number; sessions: number }

export type UsageDashboard = {
  // Providers with usage in their logs over the last 90 days.
  providers: Array<AgentKind>
  hourly: boolean
  total: UsageTotals
  byProvider: Array<UsageTotals & { provider: AgentKind }>
  // Hourly for the past 24 hours, daily otherwise; `start` is Unix ms.
  series: Array<UsageTotals & { start: number }>
  days: Array<UsageTotals & { start: number }>
  models: Array<UsageTotals & { provider: AgentKind; model: string }>
  scannedAt: number
}

// `languages` null means Whisper's ~100; otherwise ISO 639-1 codes.
export type VoiceModelInfo = {
  id: string
  installed: boolean
  sizeBytes: number
  partialBytes: number
  languages: Array<string> | null
}
export type DictationTerm = { term: string; soundsLike: Array<string> }
export type DictationOptions = {
  // The device's name, or '' for the system's default.
  microphone: string
  silenceSeconds: number | null
  model: string
  // An ISO 639-1 code, or null to let the model find out.
  language: string | null
  useGpu: boolean
  // Null keeps the model loaded until the app quits.
  keepLoadedMinutes: number | null
  removeFillers: boolean
  terms: Array<DictationTerm>
  projects: Array<string>
}
export type DictationOutcome = 'text' | 'tooShort' | 'noSound' | 'noSpeech'
// `revised` takes the place of everything since the last piece without one, this piece included.
export type DictationPiece = { type: 'piece'; text: string; revised: string | null }
export type DictationEvent =
  // Comes before the microphone opens, so that stop and cancel work from the start.
  | { type: 'starting'; id: number }
  | DictationPiece
  // The microphone is off; the last pieces are still on their way.
  | { type: 'stopped' }
  | { type: 'finished'; outcome: DictationOutcome }
  | { type: 'failed'; message: string }
export type RecordingRefusal = 'notAllowed' | 'noMicrophone' | 'microphoneBusy' | 'alreadyRecording'
export type RecordingStart =
  | { type: 'recording'; id: number; fellBack: boolean }
  | { type: 'refused'; reason: RecordingRefusal }
  // Stopped or cancelled before the microphone was open.
  | { type: 'ended' }
// `KeyboardEvent.code` of a modifier key.
export type TriggerKey = 'ControlLeft' | 'ControlRight' | 'AltLeft' | 'AltRight' | 'MetaLeft' | 'MetaRight'
export type AnywhereConfig = {
  // Null takes the system's default.
  key: TriggerKey | null
  locale: string
  reducedMotion: boolean
  dictation: DictationOptions
}
type AnywhereStatus =
  | { type: 'off' }
  | { type: 'starting' }
  | { type: 'on' }
  | { type: 'notAllowed' }
  // Wayland without the desktop's portal for global shortcuts.
  | { type: 'noPortal' }
  | { type: 'failed'; message: string }
export type AnywhereInfo = {
  status: AnywhereStatus
  defaultKey: TriggerKey
  // The desktop asks which keys to use, so the choice in Settings is only a proposal.
  asksForKey: boolean
  // False where the text only goes to the clipboard.
  canPaste: boolean
}
export type PillTrouble =
  | { type: 'microphoneNotAllowed' }
  | { type: 'noMicrophone' }
  | { type: 'microphoneBusy' }
  | { type: 'alreadyRecording' }
  | { type: 'noModel' }
  | { type: 'other'; message: string }
// Why Mood Code still holds the text.
export type PillReason = { type: 'password' } | { type: 'changed' } | { type: 'failed'; message: string }
export type PillView =
  | { type: 'listening'; level: number }
  | { type: 'writing' }
  | { type: 'done' }
  | { type: 'copied' }
  | { type: 'nothingHeard' }
  | { type: 'kept'; why: PillReason }
  | { type: 'failed'; trouble: PillTrouble }
export type PillState = { version: number; locale: string; reducedMotion: boolean; view: PillView | null }
export type VoiceDownloadFailure =
  | { type: 'connection' }
  | { type: 'server'; status: number }
  | { type: 'checksum' }
  | { type: 'diskFull'; needed: number; free: number }
  | { type: 'storage'; reason: string }
export type VoiceDownload =
  | { type: 'idle' }
  | {
      type: 'running'
      model: string
      downloaded: number
      total: number
      phase: 'downloading' | 'retrying' | 'checking'
    }
  | { type: 'failed'; model: string; failure: VoiceDownloadFailure }

// `stopped`: nobody waits for it any more, or its session was closed meanwhile.
export type NextPromptGuess = { kind: 'text'; text: string } | { kind: 'nothing' } | { kind: 'stopped' }

export type SessionOptions = {
  model: string | null
  effort: string | null
  fast: boolean
  ultracode: boolean
  access: Access
  // Absolute folders outside the working folder the agent may read; applied from the next turn.
  extraDirs: Array<string>
  // Applied when the agent starts.
  leaveOutCredits: boolean
  suggestPrompts: boolean
}

// Mirrors `claude::Start`: how a Claude session must start again until a prompt makes the CLI save it.
export type PendingStart =
  | { kind: 'new'; sessionId: string }
  | { kind: 'resume'; sessionId: string }
  | { kind: 'resumeAt'; sessionId: string; at: string }
  | { kind: 'fork'; from: string; at: string | null; sessionId: string }

export type SessionInfo = { providerSessionId: string | null; running: boolean; pendingStart: PendingStart | null }

export type ImageInput = { mediaType: string; dataBase64: string }
// `image` is set for a PNG, JPEG, GIF or WebP file of 5 MB or less.
export type AttachedPath = { path: string; name: string; isDir: boolean; size: number; image: ImageInput | null }

export type SubagentStatus = 'running' | 'done' | 'failed' | 'stopped'

// Both texts are null when the change was too big to keep.
export type ToolEdit = { path: string; oldText: string | null; newText: string | null }

export type SessionEvent =
  | { type: 'started'; providerSessionId: string }
  | { type: 'textDelta'; text: string; parentToolUseId: string | null }
  | { type: 'text'; text: string; parentToolUseId: string | null }
  | { type: 'tool'; id: string; name: string; detail: string; parentToolUseId: string | null }
  | { type: 'toolResult'; id: string; output: string; isError: boolean }
  | { type: 'toolEdits'; id: string; edits: Array<ToolEdit> }
  | { type: 'thinking'; text: string; parentToolUseId: string | null }
  | { type: 'subagent'; id: string; name: string; description: string; status: SubagentStatus }
  | { type: 'turnTokens'; tokens: number }
  | { type: 'turnDone'; ok: boolean; stopped: boolean; costUsd: number | null; durationMs: number | null }
  | { type: 'promptSuggestion'; text: string }
  | { type: 'usage'; account: AccountRef; windows: Array<UsageWindow> }
  // `resetsAt` (Unix ms) is null when the CLI did not say when the limit resets.
  | { type: 'limitReached'; resetsAt: number | null }
  | { type: 'notice'; message: string }
  | { type: 'backgroundEnded'; count: number }
  | { type: 'error'; message: string }
  | { type: 'approvalRequested'; requestId: string; kind: ApprovalKind; tool: string; detail: string }
  // `decision` null: the request went away unanswered (the turn ended or the CLI withdrew it).
  | { type: 'approvalResolved'; requestId: string; decision: ApprovalDecision | null }
  | { type: 'questionRequested'; requestId: string; questions: Array<QuestionPrompt> }
  // `answers` null: declined, or the request went away unanswered (the turn ended or the CLI withdrew it).
  | { type: 'questionResolved'; requestId: string; answers: Array<string> | null }
  | { type: 'memory'; change: MemoryChange }
  | { type: 'exited' }

export type OpenSessionRequest = {
  sessionId: string
  account: AccountRef
  cwd: string
  resumeId: string | null
  pendingStart: PendingStart | null
  options: SessionOptions
  // Null when memory is off for this thread: no Memory block and no memory tools.
  memory: MemoryRequest | null
  // Whether the thread's agent gets the simulator tools; Rust also checks that Xcode or the Android SDK is there.
  simulators: boolean
  // Whether the thread's agent gets the thread tools (thread_create, thread_send, thread_read, thread_wait, thread_list).
  threads: boolean
  // Set on a job's reviewer or planner and on a Research job: Rust opens it with no way to write and only its own tools.
  helper?: 'review' | 'plan' | 'research'
  // Only for a Research job: whether it may read the web.
  web?: boolean
  // Set on a thread that answers a question about this project: Rust lets it read there and nowhere else.
  asks?: MemoryProject
  // Set on a bot's chat and its workers; Rust puts the bot's soul and memory in front of the prompts.
  bot?: BotRequest
  // Whether the next turn works for someone else, so the agent starts with its limits.
  limited?: boolean
  // The thread works on a job, so Git in its agent's shell is set up to refuse a push. A guard against habit: the agent
  // can take it off, OpenCode does not get it, and `gh` does not know it.
  noPush?: boolean
  // Set while the thread is a run of this automation, so the rules its owner always allows apply.
  automation?: string
}

// A `look` session is read-only: Rust refuses every approval but a few reading commands.
type BotRole = 'chat' | 'worker' | 'look'
type BotRequest = { botId: string; role: BotRole }
export type FaceCharacter =
  | 'calm'
  | 'cheery'
  | 'sleepy'
  | 'curious'
  | 'grumpy'
  | 'startled'
  | 'focused'
  | 'shy'
  | 'sly'
  | 'proud'
  | 'frazzled'
  | 'cool'
  | 'dreamy'
  | 'chatty'
  | 'picky'
  | 'winky'
export type FaceColor = 'red' | 'orange' | 'yellow' | 'green' | 'cyan' | 'blue' | 'purple' | 'gray'
// A picture is a PNG, JPEG or WebP data URL of 128 KB or less.
export type Face = { type: 'drawn'; character: FaceCharacter; color: FaceColor } | { type: 'picture'; dataUrl: string }
// `toHour` is the first hour it no longer looks, up to 24.
export type LookAround = {
  enabled: boolean
  focus: string
  everyHours: number
  weekdaysOnly: boolean
  fromHour: number
  toHour: number
}
export type BotNotify = 'all' | 'needsYou' | 'none'
type StarterRepeat =
  | { type: 'minutes'; every: number }
  | { type: 'hourly'; minute: number }
  | { type: 'daily'; hour: number; minute: number }
  | { type: 'weekdays'; hour: number; minute: number }
  | { type: 'weekly'; weekdays: Array<number>; hour: number; minute: number }
  | { type: 'monthly'; day: number; hour: number; minute: number }
  | { type: 'custom'; cron: string }
export type StarterEvent =
  | 'ciFailed'
  | 'ciPassed'
  | 'pullRequestOpened'
  | 'pullRequestReady'
  | 'pullRequestMerged'
  | 'pullRequestClosed'
  | 'reviewRequested'
  | 'issueOpened'
  | 'issueLabeled'
  | 'releasePublished'
  | 'mentioned'
// What a template or a shared file brings along: no repository, project or access, and it never runs by itself.
export type StarterTrigger = {
  name: string
  when: { type: 'schedule'; repeat: StarterRepeat } | { type: 'github'; event: StarterEvent }
  prompt: string
}
export type NamedText = { name: string; text: string }
// A new bot's folder. `skills` are named by folder, `memory` as `MEMORY.md` or `memory/<file>.md`; an empty soul gets
// only its heading.
export type BotContents = {
  soul: string
  skills: Array<NamedText>
  triggers: Array<StarterTrigger>
  memory: Array<NamedText>
}
// A `.moodbot.json` file. Rust refuses keys it does not know; `memory` is missing when empty.
export type BotPackage = {
  format: string
  version: number
  name: string
  face: Face | null
  soul: string
  skills: Array<NamedText>
  triggers: Array<StarterTrigger>
  memory?: Array<NamedText>
}
export type FoundPackage = { package: BotPackage; source: string }
type BotProject = { id: string; name: string; path: string }
// `homeFolder` may start with `~/`; Rust stores it expanded. Empty on a new bot: Rust picks it, as dev builds have their own.
export type BotSettings = {
  name: string
  handle: string
  instanceId: string
  model: string | null
  homeFolder: string
  projects: Array<BotProject>
  accessOwner: Access
  accessOthersMax: Access
  face: Face
  lookAround: LookAround
  notify: BotNotify
  commitsWork: boolean
}
export type GithubEvent =
  | 'ciFailed'
  | 'ciPassed'
  | 'pullRequestOpened'
  | 'pullRequestReady'
  | 'pullRequestMerged'
  | 'pullRequestClosed'
  | 'reviewRequested'
  | 'issueOpened'
  | 'issueLabeled'
  | 'releasePublished'
  | 'mentioned'
// A `github` trigger needs at least one `owner/name`; Rust requires a label filter for Issue labeled.
export type TriggerWhen =
  | { type: 'schedule'; repeat: Repeat }
  | { type: 'github'; event: GithubEvent; repos: Array<string>; filters: Array<EventFilter> }
  | { type: 'linear'; event: LinearEvent; teams: Array<Spot>; label: string | null }
  | { type: 'slack'; channels: Array<Spot> }
export type LinearEvent = 'labelAdded' | 'mentioned'
// A Linear team or a Slack channel. The id decides, the name is only shown.
export type Spot = { id: string; name: string }
// `chat` posts into the bot's chat; the others start a worker in one of the bot's projects.
export type WorkIn =
  | { type: 'chat' }
  | { type: 'worktree'; projectId: string }
  | { type: 'checkout'; projectId: string }
type TriggerOverlap = 'skip' | 'wait' | 'parallel'
// Someone other than the owner asked for it: it never fires before `botsTriggerApprove`, and never above `cap`.
export type TriggerProposal = { by: string; cap: Access }
// `anchorAt` (Unix ms): what happened at or before it is handled; Rust moves it on create, a new `when` and resume.
export type Trigger = {
  id: string
  name: string
  when: TriggerWhen
  prompt: string
  workIn: WorkIn
  access: Access
  enabled: boolean
  overlap: TriggerOverlap
  retries: number
  proposal: TriggerProposal | null
  // Where Mood Code opens a draft pull request after a run, as it was when the owner turned that on.
  pullRequestsIn: string | null
  anchorAt: number
  createdAt: number
}
export type TriggerDraft = Omit<Trigger, 'id' | 'proposal' | 'pullRequestsIn' | 'anchorAt' | 'createdAt'> & {
  opensPullRequests: boolean
  // The repository the owner saw beside the switch. Rust turns it on for no other.
  pullRequestsIn: string | null
}
// What bot_trigger_create or bot_trigger_update asked for; null for what it left out.
export type TriggerFields = {
  triggerId: string | null
  starter: string | null
  name: string | null
  prompt: string | null
  when: TriggerWhen | null
  workIn: 'chat' | 'worktree' | 'checkout' | null
  project: string | null
  overlap: TriggerOverlap | null
  retries: number | null
  enabled: boolean | null
}
type BotChannel = 'github'
// `maxAccess` never exceeds the bot's `accessOthersMax`; Rust lowers it when that drops.
export type Asker = { login: string; channels: Array<BotChannel>; maxAccess: Access; canAskFor: string }
// `atOnce` is how many requests without a trigger run at the same time; the others wait.
type GithubChannel = { enabled: boolean; repos: Array<string>; atOnce: number }
// Known by `id` alone. `name` is what the service called them when they were added.
export type Person = { service: ConnectionService; id: string; name: string; maxAccess: Access; canAskFor: string }
export type AccessDraft = {
  askers: Array<Asker>
  people: Array<Person>
  github: GithubChannel
  openReads: boolean
}
type ChannelState = 'off' | 'paused' | 'listening' | 'signedOut' | 'rateLimited' | 'error'
// `login` is the gh account replies post as; times are Unix ms.
export type ChannelStatus = {
  state: ChannelState
  login: string | null
  checkedAt: number | null
  resumesAt: number | null
  message: string | null
}
// `nobodyNamed`: the service did not say who did it. `alreadyWorking`: a run for the same issue was still going.
type ActivityKind =
  | 'dropped'
  | 'received'
  | 'triggerFired'
  | 'answered'
  | 'notAnswered'
  | 'replyFailed'
  | 'nobodyNamed'
  | 'alreadyWorking'
  | 'edited'
// `reference` is `owner/name#number`, an issue key or a channel; `detail` is the trigger's name, the reply's URL or the error.
export type BotActivity = {
  at: number
  kind: ActivityKind
  login: string | null
  reference: string
  url: string
  detail: string | null
}
// A GitHub request that passed Who can ask (or an event for a trigger). `prompt` is what
// the agent gets, with the outside text wrapped as untrusted; `text` is the person's own words for the chat.
export type GithubRequest = {
  source?: undefined
  id: string
  botId: string
  triggerId: string | null
  event: GithubEvent
  requester: string | null
  asker: 'owner' | 'ownEvent' | 'asker' | null
  access: Access
  repo: string
  number: number | null
  url: string
  text: string | null
  title: string | null
  prompt: string
  reply: boolean
  receivedAt: number
  state: 'queued' | 'delivered' | 'answered' | 'notAnswered'
  // Set on a test run's event: the newest real one, or made-up values.
  test: 'real' | 'sample' | null
}
// The same from Linear or Slack. `about` names the issue or message thread, which has one chat of the bot.
export type ServiceRequest = Pick<
  GithubRequest,
  'id' | 'botId' | 'requester' | 'access' | 'url' | 'text' | 'title' | 'prompt' | 'reply' | 'receivedAt' | 'state'
> & {
  source: ConnectionService
  triggerId: string
  event: LinearEvent
  personId: string
  asker: 'owner' | 'asker'
  about: string
  reference: string
}
export type ChannelRequest = GithubRequest | ServiceRequest
// `worktree` is the top of the checkout, also for a project in a folder of its repository.
export type WorkPlace = { worktree: string; endedAt: number | null }
export type PullWords = { title: string; text: string }
// `words`: what the bot wrote for the pull request.
export type WorkAbout = {
  title: string
  reference: string | null
  url: string | null
  requester: string | null
  words: PullWords | null
}
// What became of an answer in Linear or Slack. `later` is tried again for a day; `unsure` is not, or it could be there
// twice.
export type SentAnswer =
  | { kind: 'nothing' | 'posted' | 'withheld' }
  | { kind: 'later' | 'unsure' | 'failed'; reason: string }

// `isBehind` while more was said than one look reads. `leftChannels` are ids of Slack channels the app is not in.
export type ServiceStatus = ChannelStatus & { isBehind: boolean; leftChannels: Array<string> }

export type WorkHold =
  | { kind: 'noRecord' | 'startNotPublished' | 'secretInWords' }
  | { kind: 'otherBranch'; branch: string }
  | {
      kind: 'runsOnGithub' | 'secret' | 'filter' | 'ownersFile' | 'ignoreList' | 'notPlain' | 'tooLarge'
      file: string
    }
  | { kind: 'nested'; folder: string }
  | { kind: 'tooMany'; limit: number }
// `leftOut`: files of the worktree that are not in the pull request. `hasCommits`: the bot committed although its owner
// does not want it to. `problem` can name folders.
export type WorkEnd = {
  pullRequest: string | null
  leftOut: Array<string>
  hasCommits: boolean
  hold: WorkHold | null
  problem: string | null
}
// `folder` holds SOUL.md, MEMORY.md and memory/ in the Memory vault; `purpose` is SOUL.md's first line of prose.
// `face` null: a bot from before faces, which gets one from its name (`faceOf`).
export type Bot = Omit<BotSettings, 'homeFolder' | 'face'> & {
  id: string
  homeFolder: string
  paused: boolean
  createdAt: number
  folder: string
  folderGone: boolean
  purpose: string | null
  face: Face | null
  starterTriggers: Array<StarterTrigger>
  triggers: Array<Trigger>
  askers: Array<Asker>
  people: Array<Person>
  github: GithubChannel
  // The owner lets other people ask although its agent can read any file on this Mac.
  openReads: boolean
}
// `name` is relative to the bot's folder: `SOUL.md`, `MEMORY.md`, `memory/<file>.md` or `skills/<name>/SKILL.md`,
// whose `title` is its description.
export type BotFile = { name: string; path: string; lines: number; title: string | null }

type MemoryProject = { name: string; path: string }
export type MemoryRequest = { project: MemoryProject | null }
// Paths are vault-relative without `.md` (`me/preferences`); `index` is the index file the note is listed in.
export type MemoryUndo = {
  path: string
  previous: string | null
  index: string
  lineBefore: string | null
  lineAfter: string | null
  // A mark of the note as this change left it; undo refuses a note that reads differently by now.
  left?: string
  // A rename or move: the note's new path and the notes whose links followed it.
  renamed?: {
    to: string
    after: string
    links: Array<MemoryLinkEdit>
    indexes: Array<MemoryLinkEdit>
    indexLinks: Array<MemoryLinkEdit>
    logged: Array<{ id: string; before: string; after: string }>
  }
}
type MemoryLinkEdit = { path: string; before: string; after: string }
// `undo` is null when the note kept its path.
export type MemorySaved = { path: string; undo: MemoryUndo | null }
export type MemoryChangeKind = 'added' | 'updated' | 'removed'
export type MemoryChange = { kind: MemoryChangeKind; label: string; path: string; undo: MemoryUndo }
// `scope` is `me`, `notes` or a project's slug; `file` is the absolute path. `body` leaves out the front matter and
// the title heading; `properties` leaves out `by`, which `byUser` reports.
export type MemoryNote = {
  path: string
  file: string
  scope: string
  title: string
  label: string
  date: string | null
  body: string
  properties: Array<{ key: string; value: string }>
  byUser: boolean
}
// `folder` is a vault folder whose project is no longer in the app.
export type MemoryFolder =
  | { type: 'me' }
  | { type: 'notes' }
  | { type: 'project'; name: string; path: string }
  | { type: 'folder'; slug: string }
export type MemoryNoteInput = { title: string; label: string; body: string }
export type MemoryRecentChange = {
  id: string
  at: number
  kind: MemoryChangeKind
  label: string
  path: string
  threadId: string | null
  canUndo: boolean
}
// `folder` is the first part of the path, empty for a file at the vault's top; `label` is its index line.
export type MemoryGraphNote = {
  path: string
  title: string
  label: string
  folder: string
  tags: Array<string>
  updatedAt: number
  isIndex: boolean
  isYours: boolean
}
export type MemoryReason =
  | { type: 'tags'; tags: Array<string> }
  | { type: 'mention'; by: string }
  | { type: 'words'; words: Array<string> }
type MemoryGraphLine =
  | { from: string; to: string; kind: 'link' }
  | { from: string; to: string; kind: 'related'; reason: MemoryReason }
// `missing` holds the paths that links name and no note has; lines may lead to them.
export type MemoryGraph = { notes: Array<MemoryGraphNote>; lines: Array<MemoryGraphLine>; missing: Array<string> }
export type MemoryBacklink = {
  path: string
  title: string
  lines: Array<{ before: string; text: string; after: string }>
}
// `model` null is the provider's cheapest.
export type TitleRequest = {
  account: AccountRef
  model: string | null
  prompts: Array<string>
  answer: string | null
}

export type CurateRequest = {
  threadId: string
  account: AccountRef
  model: string | null
  project: MemoryProject | null
  // The folders of the projects a bot's thread works in; its own project is none of them.
  worksIn: Array<string>
  // Null for a project on another computer, whose soul this one leaves alone.
  folder: string | null
  transcript: string
}
export type MemoryAccess = {
  enabled: boolean
  // Every local project, the last used first.
  projects: Array<MemoryProject & { on: boolean; shared: boolean; archived: boolean }>
}
// The real paths of the projects that are private or off, removed ones too.
export type ClosedFolders = { private: Array<string>; off: Array<string> }
export type AskedProject = { type: 'open' } | { type: 'unknown' } | { type: 'refused'; reason: string }
export type SoulDraftRequest = {
  threadId: string | null
  account: AccountRef
  model: string | null
  project: MemoryProject
  // The answer is null when there is a soul already.
  isFirst: boolean
}

export type CatalogModel = {
  id: string
  displayName: string
  description: string
  efforts: Array<string>
  defaultEffort: string | null
  supportsFast: boolean
}
type CatalogCommand = { name: string; description: string; argumentHint: string }
export type Catalog = {
  models: Array<CatalogModel>
  commands: Array<CatalogCommand>
  account: { email: string | null; plan: string | null } | null
  // Why the account cannot use fast mode, worded for a tooltip; null when it can (or the CLI cannot tell yet).
  fastUnavailable: string | null
}

// `data` is base64 of the raw pty bytes; a UTF-8 character can be split across two events.
export type TerminalEvent =
  | { type: 'data'; data: string }
  | { type: 'scope'; scope: string }
  | { type: 'exit'; code: number | null }

export type FormatterTool =
  | 'prettier'
  | 'ruff'
  | 'rustfmt'
  | 'gofmt'
  | 'googleJavaFormat'
  | 'clangFormat'
  | 'csharpier'
  | 'swiftFormat'
  | 'ktlint'
  | 'shfmt'
  | 'rubocop'
  | 'phpCsFixer'
  | 'dartFormat'
  | 'stylua'
  | 'mixFormat'
  | 'zigFmt'
  | 'scalafmt'
  | 'ormolu'
  | 'sqlFormatter'
  | 'taplo'
  | 'terraformFmt'
// `fileTypes` holds extensions with their dot (`.ts`) and exact file names (`Dockerfile`).
export type CustomFormatter = { id: string; name: string; fileTypes: Array<string>; command: string; enabled: boolean }
// `leftOut` are installed plugins whose formatter the user left out.
export type FormatterConfig = {
  custom: Array<CustomFormatter>
  disabled: Array<FormatterTool>
  useProject: boolean
  leftOut: Array<string>
  mainFolder: string | null
}
export type FormatterRoute =
  | { source: 'project'; name: string }
  | { source: 'custom'; name: string }
  | { source: 'plugin'; name: string; plugin: string }
  | { source: 'builtin'; tool: FormatterTool }
  // The project's own formatter, which is not in its node_modules.
  | { source: 'notInstalled'; name: string }
  | { source: 'none' }
// `format_text` rejects with this object instead of a plain string.
export type FormatError =
  | { type: 'unsupported' }
  | { type: 'missing'; tool: FormatterTool; plugin: string }
  | { type: 'failed'; name: string; message: string }
  | { type: 'timedOut'; name: string; seconds: number }
export type ProjectFormatterInfo = { name: string; path: string }

type PluginCategory = 'language' | 'iconTheme'
export type PluginRole = 'formatter' | 'languageServer' | 'linter' | 'icons'
export type PluginNeeds =
  | 'go'
  | 'rust'
  | 'jdk'
  | 'jdk21'
  | 'dotnet'
  | 'ruby'
  | 'php'
  | 'node'
  | 'xcode'
  | 'dart'
  | 'elixir'
  | 'zig'
  | 'coursier'
  | 'ghcup'
  | 'terraform'
type PluginToolKind = 'bundled' | 'download' | 'npm' | 'toolchain' | 'system' | 'planned'
// `size` is null when there is no build for this platform; toolchain and system tools have size 0.
export type PluginToolInfo = {
  id: string
  name: string
  roles: Array<PluginRole>
  kind: PluginToolKind
  size: number | null
  version: string | null
  needs: PluginNeeds | null
  commands: Array<string>
  uninstall: string | null
}
export type PluginInfo = {
  id: string
  name: string
  category: PluginCategory
  wave: number
  extensions: Array<string>
  fileNames: Array<string>
  tools: Array<PluginToolInfo>
}
export type ToolFound =
  | { type: 'bundled' }
  | { type: 'managed'; path: string; version: string; outdated: boolean }
  // A system tool is `outdated` when it is a toolchain tool older than its pinned install command.
  | { type: 'system'; path: string; outdated: boolean }
  | { type: 'missing' }
export type PluginToolStatus = { id: string; found: ToolFound; version: string | null }
export type NeedStatus = { needs: PluginNeeds; path: string | null; version: string | null }
export type PluginStatus = { id: string; tools: Array<PluginToolStatus>; needs: Array<NeedStatus> }
export type DownloadProgress = { downloaded: number; total: number }
export type AdoptedTool = { plugin: string; tool: string }
// `memory` is resident bytes of the server and every process under it, summed over windows.
export type ServerMemory = { tool: string; root: string; memory: number; processes: number }
export type LanguageCount = { plugin: string; files: number }
// `complete` is false when a limit in depth, count or time ended the reading.
export type FolderLanguages = { languages: Array<LanguageCount>; readable: boolean; complete: boolean }
export type IconThemeMap = {
  file: string | null
  folder: string | null
  folderExpanded: string | null
  fileExtensions: Record<string, string>
  fileNames: Record<string, string>
  folderNames: Record<string, string>
  folderNamesExpanded: Record<string, string>
  languageIds: Record<string, string>
  icons: Record<string, string>
}

export type PluginProblem = { path: string; message: string }
export type PluginPermission =
  | 'workspace:read'
  | 'workspace:write'
  | 'git:read'
  | 'threads:read'
  | 'composer:write'
  | 'notifications'
type PluginProgram = { id: string; command: Array<string>; allowArgs: boolean; allowStdin: boolean }
export type PluginTool = { id: string; title: string; icon: string; entry: string }
export type PluginThemeItem = { id: string; title: string; kind: 'dark' | 'light'; path: string }
export type PluginFileItem = { id: string; title: string; path: string }
type PluginFormatter = { id: string; title: string; fileTypes: Array<string>; command: Array<string> }
type PluginLanguageServer = PluginFormatter & { languageId: string; install: string | null }
type PluginCommandAction =
  | { type: 'openTool'; tool: string }
  | { type: 'insertPrompt'; prompt: string }
  | { type: 'runProgram'; program: string }
  | { type: 'openUrl'; url: string }
export type PluginCommand = { id: string; title: string; action: PluginCommandAction }
export type PluginStatusItem = { id: string; text: string; tool: string | null }
export type PluginBotItem = PluginFileItem & { description: string }
export type PluginAutomationItem = PluginFileItem & {
  description: string
  when: { type: 'schedule'; repeat: StarterRepeat } | { type: 'github'; event: AutomationGithubEvent }
  workspace: AutomationWorkspace
}
export type PluginContributes = {
  tools: Array<PluginTool>
  themes: Array<PluginThemeItem>
  iconThemes: Array<PluginFileItem>
  formatters: Array<PluginFormatter>
  languageServers: Array<PluginLanguageServer>
  commands: Array<PluginCommand>
  // `key` is already in the app's own form ("Shift+Meta+KeyT").
  keybindings: Array<{ command: string; key: string }>
  statusItems: Array<PluginStatusItem>
  prompts: Array<PluginFileItem>
  botTemplates: Array<PluginBotItem>
  automationTemplates: Array<PluginAutomationItem>
}
export type PluginManifest = {
  id: string
  name: string
  version: string
  description: string
  author: { name: string; url: string | null } | null
  homepage: string | null
  icon: string | null
  permissions: Array<PluginPermission>
  network: Array<string>
  programs: Array<PluginProgram>
  contributes: PluginContributes
}
export type UserPluginSource =
  | { type: 'folder'; path: string }
  | { type: 'git'; url: string; reference: string | null; label: string; commit: string; hash: string }
export type PluginCommandLine = {
  kind: 'programs' | 'formatters' | 'languageServers'
  id: string
  title: string | null
  line: string
  allowArgs: boolean
  allowStdin: boolean
  // An interpreter or shell the plugin can feed.
  runsAnyCode: boolean
  isNew: boolean
}
// `review` holds a plugin back until the user approves what changed; `broken` has `problems`.
export type UserPlugin = {
  id: string
  name: string
  source: UserPluginSource
  enabled: boolean
  health: 'ready' | 'review' | 'broken'
  problems: Array<PluginProblem>
  manifest: PluginManifest | null
  commands: Array<PluginCommandLine>
  dir: string
  // Changes with every edit or update of the plugin's files.
  revision: string
  // Tools that never answered before the app last ended.
  stuckTools: Array<string>
}
export type PluginReview = {
  token: string
  isKnown: boolean
  source: UserPluginSource
  manifest: PluginManifest
  commands: Array<PluginCommandLine>
  newPermissions: Array<string>
  newHosts: Array<string>
  // Set for a new version of an installed plugin.
  update: { label: string; changedFiles: number } | null
}
export type PluginTemplate = 'tool' | 'theme' | 'iconTheme' | 'formatter' | 'languageServer' | 'commands' | 'templates'
export type PluginRun = { code: number | null; stdout: string; stderr: string }
// What Rust allowed a tool to do; everything but `value` is carried out by the page.
export type PluginHostReply =
  | { type: 'value'; json: string }
  | { type: 'context' }
  | { type: 'threads' }
  | { type: 'openFile'; path: string; line: number | null }
  | { type: 'openTool'; tool: string }
  | { type: 'openUrl'; url: string; host: string }
  | { type: 'setStatus'; item: string; text: string }
  | { type: 'insertText'; text: string }
  | { type: 'notify'; title: string; body: string }

type LspTypescriptInfo = { version: string; source: 'project' | 'bundled'; tsserverPath: string; nodePath: string }
export type LspServerInfo = {
  name: string
  version: string | null
  path: string
  typescript: LspTypescriptInfo | null
  initializationOptions: unknown
  // Pushed with `workspace/didChangeConfiguration` and read by section for `workspace/configuration`; null for none.
  settings: Record<string, unknown> | null
}
// `line` and `column` are 1-based, as linters report them.
export type LintDiagnostic = {
  line: number
  column: number | null
  severity: 'error' | 'warning' | 'info'
  message: string
  code: string | null
}
export type LspStart = { type: 'started'; server: LspServerInfo } | { type: 'noNode' } | { type: 'noPackages' }
// `body` is one JSON-RPC message from the server, without its Content-Length header.
export type LspEvent =
  | { type: 'message'; body: string }
  | { type: 'download'; name: string; downloaded: number; total: number }
  | { type: 'exited'; code: number | null; stderr: string }

// `replacement` null only finds.
export type FindQuery = {
  pattern: string
  matchCase: boolean
  wholeWord: boolean
  isRegex: boolean
  preserveCase: boolean
  replacement: string | null
}
// `openFiles` searches only those, ignored or not; `changedFiles` looks again at those of the usual files.
export type SearchQuery = FindQuery & {
  include: Array<string>
  exclude: Array<string>
  ignoredFiles: boolean
  openFiles: Array<string> | null
  changedFiles: Array<string> | null
  countOnly: boolean
}
// `column` and `length` count UTF-16 code units; `line` is 1-based. `before`, `text` and `after` are the line as shown.
export type SearchMatch = {
  line: number
  column: number
  length: number
  before: string
  text: string
  after: string
  replacement?: string
}
export type SearchCaution = 'lockFile' | 'generated' | 'minified' | 'notTheName'
export type Refusal =
  | {
      type:
        | 'changed'
        | 'missing'
        | 'readOnly'
        | 'outside'
        | 'hardLink'
        | 'git'
        | 'package'
        | 'tooLarge'
        | 'binary'
        | 'encoding'
        | 'slow'
        | 'stopped'
        | 'invalid'
        | 'exists'
        | 'unsaved'
    }
  | { type: 'failed'; message: string }
// `count` is every match in the file; `matches` ends early when the list is full.
export type SearchFile = {
  path: string
  version: string
  count: number
  matches: Array<SearchMatch>
  caution?: SearchCaution
  // Set when the file is listed but may never be changed.
  locked?: Refusal
}
export type SymbolKind =
  | 'class'
  | 'interface'
  | 'enum'
  | 'type'
  | 'module'
  | 'function'
  | 'method'
  | 'variable'
  | 'implementation'
  | 'selector'
  | 'heading'
// `column` and `length` count UTF-16 code units from 0; `line` and `endLine` count from 1.
export type ScannedSymbol = {
  name: string
  kind: SymbolKind
  line: number
  column: number
  length: number
  endLine: number
  depth: number
  container: string | null
}
type SymbolHit = ScannedSymbol & { path: string }
export type SymbolHits = { hits: Array<SymbolHit>; total: number }
export type CheckProblem = {
  path: string
  line: number
  column: number
  length: number
  severity: 'error' | 'warning'
  message: string
  code: string | null
}

type CheckGap = 'noNode' | 'needsBuild' | 'tooMuchOutput' | 'tookTooLong' | 'failed'

// `gap` is why it may not have seen everything, `said` what the tool wrote then.
export type CheckRun = { tool: string; folder: string; gap: CheckGap | null; said: string | null }

export type CheckSkipped = { reason: 'tooMany' | 'outsideWorkspace' | 'committedCompiler'; path: string }

export type ProjectCheck = {
  problems: Array<CheckProblem>
  runs: Array<CheckRun>
  skipped: Array<CheckSkipped>
  isCut: boolean
}

// Zero-based, as a language server gives them.
export type PlaceRange = { start: { line: number; character: number }; end: { line: number; character: number } }
export type LeftOutFiles = {
  reason: 'tooLarge' | 'binary' | 'encoding' | 'slow' | 'link' | 'unreadable'
  count: number
  paths: Array<string>
}
type SearchSummary = {
  files: number
  matches: number
  limited: boolean
  cancelled: boolean
  leftOut: Array<LeftOutFiles>
}
export type SearchProblem =
  | { type: 'pattern'; message: string }
  | { type: 'unknownGroup'; group: string; groups: number }
  | { type: 'glob'; glob: string; message: string }
type SearchOutcome = { type: 'done'; summary: SearchSummary } | { type: 'problem'; problem: SearchProblem }

// Unsaved text of an open file, with `\n` line breaks. It is used instead of the file on disk.
export type OpenText = { path: string; text: string }
// Offsets in the text before any of the edits, as CodeMirror takes them.
export type TextEdit = { from: number; to: number; insert: string }
export type OpenEdits = { path: string; edits: Array<TextEdit> }
export type LeftFile = { path: string; reason: Refusal }
export type EditLabel = { kind: 'replace' | 'rename' | 'fix'; from: string; to: string }
// `open` still has to be done in the editor; `id` undoes everything.
export type EditReport = {
  id: string | null
  written: Array<{ path: string; version: string; changes: number }>
  open: Array<OpenEdits>
  left: Array<LeftFile>
  // Another computer with an older Mood Code leaves these out.
  moved?: Array<MovedPath>
  created?: Array<string>
  deleted?: Array<string>
}
export type UndoReport = {
  restored: Array<string>
  open: Array<OpenEdits>
  left: Array<LeftFile>
  moved?: Array<MovedPath>
  deleted?: Array<string>
}
// A step of a language server's `WorkspaceEdit`. After a rename the file goes by its new path.
export type EditStep =
  | { type: 'edit'; path: string; edits: Array<{ range: PlaceRange; newText: string }> }
  | { type: 'create'; path: string; overwrite: boolean; ignoreIfExists: boolean }
  | { type: 'rename'; from: string; to: string; ignoreIfExists: boolean }
  | { type: 'delete'; path: string; ignoreIfMissing: boolean }
export type FileOp =
  | { type: 'create'; path: string; text: string }
  | { type: 'move'; from: string; to: string }
  | { type: 'delete'; path: string; version: string }
type FileEdits = { path: string; version: string; edits: Array<TextEdit> }
// Each match of `files` is the edit at the same place in `edits`; `refused` are the steps that stop the whole change.
export type PreparedEdits = {
  files: Array<SearchFile>
  edits: Array<FileEdits>
  ops: Array<FileOp>
  refused: Array<LeftFile>
}
export type RecentEdit = { id: string; at: number; label: EditLabel; files: number; changes: number }
// Matches by their place in the file; without `only`, all but `skip`.
export type ReplacePick = { path: string; version: string; only?: Array<number>; skip?: Array<number> }
type ReplaceOutcome = { type: 'done'; report: EditReport } | { type: 'problem'; problem: SearchProblem }
export type ReplacePreview =
  | { type: 'done'; before: string; after: string }
  | { type: 'refused'; reason: Refusal }
  | { type: 'problem'; problem: SearchProblem }
// `marks` holds the start and end of each match in turn.
type FindInText =
  | { type: 'marks'; marks: Array<number>; more: boolean }
  | { type: 'slow' }
  | { type: 'problem'; problem: SearchProblem }
type ReplaceInText =
  | { type: 'edits'; edits: Array<TextEdit> }
  | { type: 'slow' }
  | { type: 'problem'; problem: SearchProblem }

// Mirrors `repeat::Repeat`; times are in the Mac's local time zone.
export type Repeat =
  | { type: 'manual' }
  | { type: 'minutes'; every: number }
  | { type: 'hourly'; minute: number }
  | { type: 'daily'; hour: number; minute: number }
  | { type: 'weekdays'; hour: number; minute: number }
  | { type: 'weekly'; weekdays: Array<number>; hour: number; minute: number }
  | { type: 'monthly'; day: number; hour: number; minute: number }
  | { type: 'custom'; cron: string }
export type Missed = { type: 'run' } | { type: 'within'; hours: number } | { type: 'skip' }
// `after` (Unix ms): due times at or before it are already handled.
type TimeTrigger = {
  id: string
  when: { type: 'schedule'; repeat: Repeat } | { type: 'once'; at: number }
  after: number
}
// `id` is an automation's or a bot's.
export type ScheduleEntry = { id: string; enabled: boolean; missed: Missed; times: Array<TimeTrigger> }
export type ScheduleFire = {
  ownerId: string
  triggerId: string
  dueAt: number
  firedAt: number
  kind: 'run' | 'runLate' | 'missed'
}
export type ScheduleProblem = { ownerId: string; triggerId: string; message: string }
type FilterField = 'author' | 'title' | 'baseBranch' | 'headBranch' | 'label' | 'draft'
type FilterOp = 'is' | 'isNot' | 'contains' | 'startsWith'
export type EventFilter = { field: FilterField; op: FilterOp; value: string }
type AutomationGithubEvent = Exclude<GithubEvent, 'mentioned'>
export type GithubWatch = {
  id: string
  event: AutomationGithubEvent
  repos: Array<string>
  filters: Array<EventFilter>
  anchorAt: number
}
export type AutomationWatch = { id: string; github: Array<GithubWatch>; webCall: string | null }
// `event` is null for a web call; the texts are clipped, the agent gets the whole of them.
export type AutomationEvent = {
  id: string
  scheduleId: string
  triggerId: string
  receivedAt: number
  sample: boolean
  event: GithubEvent | null
  title: string | null
  text: string | null
  url: string | null
  reference: string | null
  author: string | null
}
export type AutomationStatus = {
  github: ChannelStatus
  webCall: { port: number | null; listening: boolean; message: string | null }
  tokens: Array<string>
}
export type AfterRun = { name: string; outcome: string; result: string | null }
export type PromptParts = {
  instructions: string
  eventId: string | null
  after: AfterRun | null
  checkOutput: string | null
  lastResult: string | null
}
export type CheckResult = { outcome: 'passed' | 'failed' | 'timedOut'; code: number | null; output: string }
export type RuleKind =
  | { type: 'command'; tool: string; command: string }
  | { type: 'commandPrefix'; tool: string; prefix: string }
  | { type: 'files'; tool: string }
export type StandingRule = { id: string; createdAt: number; rule: RuleKind }
export type AfterOutcome = 'finished' | 'succeeded' | 'failed'
export type AutomationWhen =
  | { type: 'schedule'; repeat: Repeat }
  | { type: 'once'; at: number }
  | { type: 'github'; event: AutomationGithubEvent; repos: Array<string>; filters: Array<EventFilter> }
  | { type: 'webCall' }
  | { type: 'after'; scheduleId: string; outcome: AfterOutcome }
export type AutomationWorkspace = 'none' | 'checkout' | 'worktree'
export type AutomationFields = {
  name?: string
  description?: string
  instructions?: string
  triggers?: Array<AutomationWhen>
  folder?: string
  workspace?: AutomationWorkspace
  access?: Access
  checkCommand?: string
  retries?: number
  timeLimitMinutes?: number
  enabled?: boolean
}
export type AutomationChange =
  | { type: 'create'; fields: AutomationFields }
  | { type: 'update'; scheduleId: string; fields: AutomationFields }
  | { type: 'delete'; scheduleId: string }
  | { type: 'run'; scheduleId: string }
export type ScheduleFiles = { instructions: string; proposed: string | null }
export type ImportableTask = { folder: string; name: string; description: string; instructions: string }

export type SkillAgent = 'claude' | 'codex' | 'shared' | 'cursor' | 'opencode' | 'gemini'

export type SkillSource =
  | { type: 'home' }
  | { type: 'project'; projectId: string; projectName: string }
  | { type: 'plugin'; pluginName: string }

export type Skill = {
  // The real SKILL.md path: links to one folder are one skill.
  id: string
  name: string
  description: string
  source: SkillSource
  agents: Array<SkillAgent>
  updatedAt: number
  file: string
  dir: string
  links: Array<string>
  // Other real SKILL.md files with the same name.
  copies: Array<string>
  manualOnly: boolean
}

type SkillFolder = {
  path: string
  agent: SkillAgent
  source: SkillSource
  exists: boolean
  count: number
  skipped: number
}

export type SkillScan = { home: string; skills: Array<Skill>; folders: Array<SkillFolder> }

export type SkillProjectRef = { id: string; name: string; path: string }

export type InspectedSkillFile = { path: string; size: number; isFlagged: boolean }

export type InspectedSkill = {
  key: string
  name: string
  description: string
  installName: string
  skillMd: string
  files: Array<InspectedSkillFile>
  fileCount: number
  exists: boolean
}

export type SkillInspection = { id: string; source: string; skills: Array<InspectedSkill> }

export type HubAgentId =
  | 'claude'
  | 'codex'
  | 'antigravity'
  | 'cursor'
  | 'opencode'
  | 'copilot'
  | 'hermes'
  | 'openclaw'
  | 'gemini'
  | 'qwen'
  | 'kiro'

export type HubAgent = {
  id: HubAgentId
  tag: string
  name: string
  home: string
  skills: string | null
  readsSharedSkills: boolean
  instructions: string | null
  hooks: boolean
  mcp: string | null
}

export type HubAgents = { home: string; shared: string; agents: Array<HubAgent> }

export type HubFormat = 'markdown' | 'json' | 'jsonc' | 'json5' | 'toml' | 'yaml'

export type HookFormat = 'claude' | 'cursor' | 'copilot' | 'antigravity' | 'hermes'

export type ProblemKind =
  | 'sharedInstructionsMissing'
  | 'skillsNotLinked'
  | 'skillCopies'
  | 'instructionsNotShared'
  | 'mcpMissing'
  | 'hooksNotShared'

export type SyncProblem = {
  kind: ProblemKind
  fixable: boolean
  items: Array<{ agent: HubAgentId; names: Array<string> }>
  source: HubAgentId | null
}

export type SyncRatio = { using: number; of: number }

export type SyncCheck = {
  shared: { path: string; skills: number; instructionFiles: number; hookScripts: number; mcpServers: number }
  agents: Array<{ id: HubAgentId; problems: number }>
  skills: SyncRatio
  instructions: SyncRatio
  hooks: SyncRatio
  problems: Array<SyncProblem>
  checkedAt: number
}

export type DiffLine = { kind: 'same' | 'add' | 'remove' | 'gap'; text: string }

export type PlanOp =
  | { type: 'create'; path: string; agent: HubAgentId | null; diff: Array<DiffLine> }
  | { type: 'link'; path: string; target: string; agent: HubAgentId }
  | { type: 'replace'; path: string; target: string; agent: HubAgentId }
  | { type: 'edit'; path: string; agent: HubAgentId | null; diff: Array<DiffLine> }

export type SyncPlan = { id: string; ops: Array<PlanOp>; skipped: Array<{ path: string; reason: string }> }

export type OpResult = { path: string; error: string | null }

export type HubSection = 'instructions' | 'hooks' | 'configs'

type FileGroupKind =
  | { type: 'shared' }
  | { type: 'profiles' }
  | { type: 'agent'; agent: HubAgentId }
  | { type: 'agentHome' }
  | { type: 'projects' }

export type HubFile = {
  path: string
  exists: boolean
  readers: Array<HubAgentId>
  project: { id: string; name: string } | null
  pointer: string | null
  mcp: number | null
  hooks: number | null
  hookFormat: HookFormat | null
  isSource: boolean
}

export type FileGroup = { kind: FileGroupKind; folder: string | null; files: Array<HubFile> }

// `version` is a hash of the bytes on disk, or `missing`; a save names the version it started from.
export type HubText = { path: string; text: string; version: string; format: HubFormat; exists: boolean }

export type WriteOutcome =
  | { type: 'saved'; version: string; backup: string | null }
  | { type: 'conflict'; version: string }
  | { type: 'invalid'; message: string; line: number | null }

export type HookTest = { exitCode: number | null; output: string; timedOut: boolean }

export type OffHook = { id: string; event: string; entry: unknown }

export type McpTransport = 'stdio' | 'http'

export type McpServer = {
  name: string
  transport: McpTransport
  command: string | null
  args: Array<string>
  url: string | null
  env: Record<string, string>
  headers: Record<string, string>
}

export type McpRow = {
  name: string
  entries: Array<{ agent: HubAgentId | null; file: string; server: McpServer }>
  state: 'ok' | 'signIn' | 'error'
}

// Mirrors QuitMode in src-tauri/src/menu.rs.
export type QuitMode = 'immediately' | 'hold' | 'ask'

// Mirrors MenuSpec in src-tauri/src/menu.rs. `reload` and `devtools` only appear in debug builds.
export type NativeMenuItem =
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'selectAll'
  | 'minimize'
  | 'zoom'
  | 'fullscreen'
  | 'bringAllToFront'
  | 'reload'
  | 'devtools'
// `accelerator` is a KeyCombo ("Shift+Meta+KeyP"); one Rust cannot read leaves the item without keys.
export type MenuEntry =
  | { type: 'command'; id: string; title: string; accelerator: string | null }
  | { type: 'native'; item: NativeMenuItem; title?: string }
  | { type: 'separator' }
  | { type: 'submenu'; title: string; items: Array<MenuEntry> }
export type TopMenu = { title: string; role: 'window' | 'help' | null; items: Array<MenuEntry> }
export type MenuSpec = { app: Array<MenuEntry>; menus: Array<TopMenu> }
// `repeat`: the item fired again from a held key.
export type MenuCommand = { id: string; repeat: boolean }
type MusicStatus = 'stopped' | 'waiting' | 'playing' | 'paused' | 'held'
export type MusicTrouble = 'noTracks' | 'nothingPlays' | 'noOutput'
export type MusicNow = {
  status: MusicStatus
  trackId: string | null
  // Seconds into the track at `measuredAt` (Unix milliseconds); it runs on from there while playing.
  position: number
  measuredAt: number
  // 0 to 1.
  volume: number
  shuffle: boolean
  trouble: MusicTrouble | null
}
export type MusicProblem = 'missing' | 'damaged' | 'offline' | 'download'
export type MusicTrack = {
  id: string
  title: string
  artist: string | null
  seconds: number | null
  isDefault: boolean
  source: string | null
  license: string | null
  isOn: boolean
  problem: MusicProblem | null
}
export type MusicLibrary = {
  rows: Array<MusicTrack>
  defaultsOn: boolean
  folder: string | null
  folderProblem: 'missing' | 'notAllowed' | null
  isReading: boolean
  saveProblem: string | null
}
export type MusicState = { now: MusicNow; library: MusicLibrary }

export type TraySpec = {
  count: number
  heading: string
  threads: Array<{ id: string; title: string }>
  music: { title: string; toggle: string; next: string } | null
  inbox: string
  open: string
  quit: string
}

// The files with unsaved text and the folders of busy terminals in one IDE window; a null key asks the windows for them.
// `paths` hold work that would be lost; `open` is only looked at.
export type InUse = { windowKey: string | null; paths: Array<string>; open: Array<string> }
// `suggestionsOff` holds project ids and comes only from the main window, the one with the project settings.
export type StateSync = {
  source: string
  settings: Settings
  overrides: KeyOverrides
  suggestionsOff?: Array<string>
}

export type FontFamily = { family: string; monospace: boolean }
export type ThemeSort = 'downloadCount' | 'relevance' | 'averageRating' | 'timestamp'
// `icon` is a data URL; Rust fetched it so the web view makes no request.
export type ThemeExtension = {
  id: string
  namespace: string
  name: string
  displayName: string
  description: string
  downloads: number
  version: string
  license: string
  icon: string | null
}
type ThemeContribution = { label: string | null; uiTheme: string | null; path: string }
// `files`: the package's JSON and plist text by VSIX path (`extension/themes/x.json`).
export type ThemePackage = {
  id: string
  displayName: string
  version: string
  themes: Array<ThemeContribution>
  files: Record<string, string>
}

export type RemoteListenMode = 'all' | 'tailscale' | 'localhost'
export type RemoteServerState =
  | { state: 'off' }
  | { state: 'listening'; port: number }
  | { state: 'portInUse'; port: number }
  | { state: 'error'; message: string }
type RemoteAddress = { ip: string; kind: 'lan' | 'tailscale'; interface: string }
export type RemotePeer = 'lan' | 'tailscale' | 'local' | 'other'
export type RemoteDeviceKind = 'phone' | 'desktop'
// `fingerprint` is the first 8 base32 characters of the SHA-256 of the phone's public key, also shown on the phone.
export type RemoteDevice = {
  id: string
  name: string
  platform: string
  pairedAt: number
  lastSeenAt: number | null
  fingerprint: string
  connection: RemotePeer | null
  kind: RemoteDeviceKind
}
type RemotePairRequest = {
  requestId: string
  deviceName: string
  platform: string
  fingerprint: string
  kind: RemoteDeviceKind
}
type RemotePairing = {
  kind: RemoteDeviceKind | null
  expiresAt: number | null
  request: RemotePairRequest | null
  paired: { deviceId: string; name: string } | null
}
export type RemoteStatus = {
  enabled: boolean
  port: number
  listen: RemoteListenMode
  customAddresses: Array<string>
  server: RemoteServerState
  addresses: Array<RemoteAddress>
  machineName: string
  devices: Array<RemoteDevice>
  pairing: RemotePairing
  dispatcher: boolean
}
export type RemoteConfigPatch = Partial<Pick<RemoteStatus, 'enabled' | 'port' | 'listen' | 'customAddresses'>>
// `svg` is empty and `code` set for a desktop pairing; `fingerprint` is this computer's own key.
export type RemotePairStart = {
  link: string
  svg: string
  expiresAt: number
  code: string | null
  fingerprint: string
}
export type RemoteBridgeMessage =
  | { type: 'command'; dispatchId: number; deviceId: string; command: Command }
  | { type: 'watchSet'; threadIds: Array<string> }
  | { type: 'connections'; count: number; desktops: number }
  | { type: 'deviceGone'; deviceId: string }

export type EnvironmentStatus =
  | { state: 'connecting' }
  | { state: 'connected'; appVersion: string; address: string }
  | { state: 'offline'; error: string | null; retryAt: number | null }
  | { state: 'needsUpdate'; remoteVersion: string; localVersion: string }
  | { state: 'updating'; remoteVersion: string }
  | { state: 'revoked' }
export type ActivityOwner =
  | { type: 'app' }
  | { type: 'thread'; threadId: string }
  | { type: 'server'; label: string; threadIds: Array<string> }
  | { type: 'terminal'; terminalId: number; window: string | null }

// `cpu` is percent of one core, summed over the process tree; `memory` is resident bytes.
export type ActivityUsage = { owner: ActivityOwner; pid: number; cpu: number; memory: number; processes: number }

export type ActivitySnapshot = { totalMemory: number; rows: Array<ActivityUsage> }

export type PortRow = {
  port: number
  addresses: Array<string>
  pid: number | null
  process: string
  owner: ActivityOwner | null
}

export type Environment = {
  id: string
  name: string
  machineName: string
  addresses: Array<string>
  port: number
  via: 'link' | 'ssh'
  ssh: SshTarget | null
  addedAt: number
  fingerprint: string
  status: EnvironmentStatus
}
// `fingerprint` is the remote's key, `deviceFingerprint` this Mac's; both screens show them for comparing.
export type EnvironmentProbe = {
  addresses: Array<string>
  port: number
  code: string
  key: string
  machineName: string
  fingerprint: string
  deviceFingerprint: string
}
type SshTarget = { host: string; user: string | null; port: number | null }
export type SshHost = { alias: string; hostName: string | null; user: string | null; port: number | null }
// Read over SSH from the other machine's running app; the user checks `fingerprint` before pairing.
// `remoteDir` is the mirror folder the environment named; `turnId` ties a sync out to its sync back.
export type SyncRequest = {
  id: string
  projectId: string
  root: string
  remoteDir: string
  envFiles: boolean
  turnId: string
}

type SyncConflictKind = 'changed' | 'deleted' | 'unsafe'

type SyncConflict = { path: string; kind: SyncConflictKind; copy: string | null }

export type SyncOutReport = {
  files: number
  sent: number
  deleted: number
  full: boolean
  kept: Array<SyncConflict>
  missed: boolean
}

export type SyncBackReport = {
  written: Array<string>
  deleted: Array<string>
  conflicts: Array<SyncConflict>
}

export type SshProbe = {
  target: SshTarget
  machineName: string
  port: number
  key: string
  fingerprint: string
  deviceFingerprint: string
  turnedOn: boolean
}
export type EnvironmentMessage =
  | { type: 'listed'; environments: Array<Environment> }
  | { type: 'status'; id: string; status: EnvironmentStatus }
  | { type: 'event'; id: string; event: RemoteEvent }

export type SnapshotRef = { type: 'turn'; turn: number } | { type: 'checkpoint'; turnId: string }

export type TakenSnapshot = { skipped: Array<{ path: string; bytes: number }> }

// `head` is the last commit, `now` the folder as it is.
export type SnapshotPoint =
  | { type: 'turn'; turn: number }
  | { type: 'end'; turn: number }
  | { type: 'head' | 'now' }
  | { type: 'tree'; id: string }

export type TurnTotals = { files: number; added: number; removed: number }

// `added` and `removed` are null for a binary file.
type FileDelta = {
  path: string
  oldPath: string | null
  change: 'added' | 'modified' | 'deleted' | 'renamed'
  added: number | null
  removed: number | null
}

// The totals count every file, also past the limit; `tooLarge` counts new files over 20 MB, which are not compared.
export type SnapshotDiff = {
  fromTree: string
  toTree: string
  files: Array<FileDelta>
  total: number
  added: number
  removed: number
  tooLarge: number
}

export type HandoffRequest = {
  root: string | null
  threadId: string
  from: string
  reason: 'usageLimit' | 'switchBack'
  prompts: Array<string>
  replies: Array<string>
  interrupted: string | null
}

export const CLI_SOURCES = ['claude', 'codex', 'opencode', 'cursor', 'gemini', 'antigravity'] as const

export type CliSource = (typeof CLI_SOURCES)[number]

// `snippet` marks where the query matched between \u0002 and \u0003; null without a query.
export type FoundSession = {
  source: CliSource
  id: string
  title: string
  firstPrompt: string
  cwd: string | null
  cwdExists: boolean
  branch: string | null
  model: string | null
  turns: number
  startedAt: number | null
  updatedAt: number
  configDir: string | null
  canResume: boolean
  snippet: string | null
}

type CliSourceInfo = { source: CliSource; supported: boolean; canResume: boolean }

export type CliHistorySearch = {
  sessions: Array<FoundSession>
  counts: Array<{ source: CliSource; count: number }>
  total: number
  sources: Array<CliSourceInfo>
  indexing: boolean
}

export type TranscriptEntry =
  | { type: 'prompt'; text: string; at: number | null }
  | { type: 'reply'; text: string }
  | { type: 'tool'; name: string; detail: string }

export type CliTranscript = {
  source: CliSource
  id: string
  title: string | null
  cwd: string | null
  cwdExists: boolean
  branch: string | null
  model: string | null
  startedAt: number | null
  updatedAt: number | null
  turns: number
  configDir: string | null
  canResume: boolean
  entries: Array<TranscriptEntry>
  truncated: boolean
}

export const ipc = {
  fontsList: () => invoke<Array<FontFamily>>('fonts_list'),
  themesSearch: (query: string, sort: ThemeSort) => invoke<Array<ThemeExtension>>('themes_search', { query, sort }),
  // Downloads the VSIX, checks its SHA-256 and returns its theme files; nothing is written to disk.
  themesInstall: (namespace: string, name: string) => invoke<ThemePackage>('themes_install', { namespace, name }),
  themesFetchUrl: (url: string) => invoke<string>('themes_fetch_url', { url }),
  listDir: (path: string) => invoke<Array<DirEntry>>('list_dir', { path }),
  listFiles: (root: string) => invoke<Array<string>>('list_files', { root }),
  readFile: (path: string) => invoke<FileRead>('read_file', { path }),
  // `encoding` is a name of the web's encoding standard, or iso-8859-1 for real Latin-1.
  readFileAs: (path: string, encoding: string) => invoke<FileRead>('read_file_as', { path, encoding }),
  writeFile: (path: string, text: string, format: TextFormat, expected: ExpectedFile) =>
    invoke<FileWrite>('write_file', { path, text, format, expected }),
  editorConfig: (path: string) => invoke<EditorConfig>('editor_config', { path }),
  editorStateLoad: () => invoke<{ session: unknown; drafts: Array<EditorDraft> }>('editor_state_load'),
  editorSessionSave: (session: unknown) => invoke<void>('editor_session_save', { session }),
  // False when the text is too much to keep.
  editorDraftSave: (draft: EditorDraft) => invoke<boolean>('editor_draft_save', { draft }),
  editorDraftDrop: (id: string) => invoke<void>('editor_draft_drop', { id }),
  editorOtherSessions: () => invoke<Array<unknown>>('editor_other_sessions'),
  // The app is about to quit or restart. It waits half a second for the first `editorFlushed`, longer while one writes.
  onEditorFlush: (handler: () => void) => listen('editor-flush', handler),
  editorFlushed: (isWriting: boolean, unkept: number) => invoke<void>('editor_flushed', { isWriting, unkept }),
  // The quit or restart stopped, since this window has text that would be lost; `editorLeave` goes on with it.
  onEditorUnkept: (handler: () => void) => listenHere('editor-unkept', handler),
  editorLeave: () => invoke<void>('editor_leave'),
  // Returns the file written in the data folder; an existing file is never replaced.
  savedPromptsExport: (markdown: string) => invoke<string>('saved_prompts_export', { markdown }),
  watchDir: (path: string) => invoke<void>('watch_dir', { path }),
  fsCreateFile: (path: string) => invoke<void>('fs_create_file', { path }),
  fsCreateDir: (path: string) => invoke<void>('fs_create_dir', { path }),
  fsCopy: (sources: Array<string>, targetDir: string) => invoke<Array<MovedPath>>('fs_copy', { sources, targetDir }),
  fsMove: (sources: Array<string>, targetDir: string) => invoke<Array<MovedPath>>('fs_move', { sources, targetDir }),
  // Where `fsMove` would put them, without moving anything.
  fsMoveTargets: (sources: Array<string>, targetDir: string) =>
    invoke<Array<MovedPath>>('fs_move_targets', { sources, targetDir }),
  fsRename: (path: string, name: string) => invoke<string>('fs_rename', { path, name }),
  fsTrash: (paths: Array<string>) => invoke<void>('fs_trash', { paths }),
  fsResolvePaths: (base: string | null, paths: Array<string>) =>
    invoke<Array<ResolvedPath | null>>('fs_resolve_paths', { base, paths }),
  gitStatus: (root: string) => invoke<GitStatus>('git_status', { root }),
  gitDiffSummary: (root: string) => invoke<GitDiffSummary>('git_diff_summary', { root }),
  gitBranches: (root: string) => invoke<GitBranches>('git_branches', { root }),
  gitChanges: (root: string) => invoke<GitChangeStats>('git_changes', { root }),
  gitFilePatch: (root: string, path: string) => invoke<GitFilePatch>('git_file_patch', { root, path }),
  gitCheckout: (root: string, branch: string) => invoke<void>('git_checkout', { root, branch }),
  gitCreateBranch: (root: string, name: string, checkout: boolean) =>
    invoke<void>('git_create_branch', { root, name, checkout }),
  gitStage: (root: string, paths: Array<string>) => invoke<void>('git_stage', { root, paths }),
  gitUnstage: (root: string, paths: Array<string>) => invoke<void>('git_unstage', { root, paths }),
  // Restores tracked files from the index and deletes untracked ones.
  gitDiscard: (root: string, paths: Array<string>) => invoke<GitDiscardOutcome>('git_discard', { root, paths }),
  // The paths left alone, because they changed after they were discarded.
  gitDiscardUndo: (root: string, items: Array<GitDiscarded>) =>
    invoke<Array<GitLeftAlone>>('git_discard_undo', { root, items }),
  gitFileVersions: (root: string, path: string) => invoke<GitFileVersions>('git_file_versions', { root, path }),
  // `amend` with an empty message keeps the last commit's message.
  gitCommit: (root: string, message: string, stageAll: boolean, amend: boolean, leaveOutCredits: boolean) =>
    invoke<GitCommitResult>('git_commit', { root, message, stageAll, amend, leaveOutCredits }),
  // Of `paths`, the ones .gitattributes marks linguist-generated.
  gitGeneratedFiles: (root: string, paths: Array<string>) =>
    invoke<Array<string>>('git_generated_files', { root, paths }),
  gitFileBase: (path: string, known: Array<string>) => invoke<GitFileBase>('git_file_base', { path, known }),
  // `text` is the whole text the index gets; `index` is the blob it was made from.
  gitStageText: (wanted: { path: string; index: string | null; text: string; format: TextFormat }) =>
    invoke<GitStageOutcome>('git_stage_text', { wanted }),
  // A read in a lane ends the one before it there, which then answers null.
  gitBlame: (lane: string, root: string, commit: string, name: string, range: [number, number] | null) =>
    invoke<GitBlame | null>('git_blame', { lane, root, commit, name, range }),
  gitHistory: (
    lane: string,
    root: string,
    commit: string,
    name: string,
    range: [number, number] | null,
    skip: number
  ) => invoke<GitHistory | null>('git_history', { lane, root, commit, name, range, skip }),
  gitReadCancel: (lane: string) => invoke<void>('git_read_cancel', { lane }),
  gitCommitMessage: (root: string, commit: string) => invoke<string>('git_commit_message', { root, commit }),
  gitFileThen: (root: string, rev: string, name: string) => invoke<GitFileThen>('git_file_then', { root, rev, name }),
  gitConflicts: (root: string) => invoke<GitConflicts>('git_conflicts', { root }),
  gitUnfinished: (root: string) => invoke<GitUnfinished | null>('git_unfinished', { root }),
  gitUnfinishedContinue: (root: string, kind: GitMergeKind) =>
    invoke<GitUnfinished | null>('git_unfinished_continue', { root, kind }),
  // False when commits made since it began stay on the branch.
  gitUnfinishedCancel: (root: string, kind: GitMergeKind) => invoke<boolean>('git_unfinished_cancel', { root, kind }),
  gitInit: (root: string) => invoke<void>('git_init', { root }),
  gitPush: (root: string) => invoke<GitPushResult>('git_push', { root }),
  // Describes the staged changes, or every change when nothing is staged; `model` null is the provider's cheapest.
  gitGenerateCommitMessage: (root: string, account: AccountRef, model: string | null, styleHint: string | null) =>
    invoke<string>('git_generate_commit_message', { root, account, model, styleHint }),
  ghStatus: () => invoke<GhStatus>('gh_status'),
  ghPrCreate: (root: string, options: PrOptions) => invoke<string>('gh_pr_create', { root, options }),
  // `base` falls back to the local branch quietly when `fromRemote` cannot fetch.
  worktreeCreate: (root: string, projectId: string, branch: string, base: string, options: WorktreeOptions) =>
    invoke<CreatedWorktree>('worktree_create', { root, projectId, branch, base, options }),
  // Returns the worktrees removed; one with uncommitted changes is skipped, and branches are kept.
  worktreeCleanup: (root: string, path: string, rule: WorktreeCleanupRule) =>
    invoke<WorktreeCleanup>('worktree_cleanup', { root, path, rule }),
  worktreeUsage: (root: string, path: string, branch: string, start: string) =>
    invoke<WorktreeUsage>('worktree_usage', { root, path, branch, start }),
  worktreeBringBack: (root: string, path: string, branch: string, start: string) =>
    invoke<BroughtBackWorktree>('worktree_bring_back', { root, path, branch, start }),
  // `branch` is the one the worktree was made for.
  worktreeState: (root: string, path: string, base: string | null, branch: string | null) =>
    invoke<WorktreeState>('worktree_state', { root, path, base, branch }),
  // A worktree for a sub-thread from a snapshot of its parent's folder, uncommitted and untracked work included.
  worktreeFromParent: (
    parent: string,
    projectId: string,
    subThreadId: string,
    branch: string,
    options: { location: string | null; leavesPrivate: boolean }
  ) => invoke<SubWorktree>('worktree_from_parent', { parent, projectId, subThreadId, branch, options }),
  // Applies the sub-thread's changes since its start (or its last merge) to the parent's folder, uncommitted.
  worktreeMergeIntoParent: (parent: string, path: string, subThreadId: string) =>
    invoke<MergedIntoParent>('worktree_merge_into_parent', { parent, path, subThreadId }),
  worktreeUnmerged: (path: string, subThreadId: string) => invoke<number>('worktree_unmerged', { path, subThreadId }),
  // With `shown` it stops when the branch or its base has other commits.
  worktreeMerge: (
    root: string,
    path: string,
    branch: string,
    base: string,
    squash: boolean,
    message: string,
    shown: WorktreeTips | null = null
  ) => invoke<WorktreeMergeResult>('worktree_merge', { root, path, branch, base, options: { squash, message, shown } }),
  // Without `force` a worktree with uncommitted changes is refused; the branch goes only when it is merged. `shown` is
  // the `jobFingerprint` of what the user agreed to lose. Without one, commits on no branch keep the worktree.
  worktreeRemove: (
    root: string,
    path: string,
    branch: string | null,
    base: string | null,
    force: boolean,
    shown: string | null = null
  ) => invoke<{ branchDeleted: boolean }>('worktree_remove', { root, path, branch, base, options: { force, shown } }),
  // `withSize` walks every file of each worktree, which is slow with a `node_modules` in it.
  worktreeList: (root: string, location: string, withSize: boolean) =>
    invoke<Array<WorktreeEntry>>('worktree_list', { root, location, withSize }),
  // `owner/repo` of the project's GitHub remote (origin first), or null.
  issuesRepo: (root: string) => invoke<string | null>('issues_repo', { root }),
  gitToolStatus: (force: boolean) => invoke<GitTool>('git_tool_status', { force }),
  scmProviderStatus: (provider: ScmProvider) => invoke<ScmProviderStatus>('scm_provider_status', { provider }),
  simulatorTools: () => invoke<SimulatorTools>('simulator_tools'),
  simulatorDevices: (platform: SimPlatform) => invoke<Array<SimDevice>>('simulator_devices', { platform }),
  simulatorOpen: (platform: SimPlatform, id: string, coldBoot: boolean) =>
    invoke<SimOpenOutcome>('simulator_open', { platform, id, coldBoot }),
  // Resolves once the device has booted.
  simulatorWaitBooted: (platform: SimPlatform, id: string) => invoke<void>('simulator_wait_booted', { platform, id }),
  simulatorShutdown: (platform: SimPlatform, id: string) => invoke<void>('simulator_shutdown', { platform, id }),
  simulatorErase: (id: string) => invoke<void>('simulator_erase', { id }),
  simulatorEngine: () => invoke<SimulatorEngine>('simulator_engine'),
  // A data URL for a screenshot the simulator tools saved; any other path is refused.
  simulatorScreenshotUrl: (path: string) => invoke<string>('simulator_screenshot_url', { path }),
  issuesList: (root: string, query: IssueQuery) => invoke<IssuePage>('issues_list', { root, query }),
  issuesView: (root: string, number: number) => invoke<IssueDetail>('issues_view', { root, number }),
  issuesLabels: (root: string) => invoke<Array<IssueLabel>>('issues_labels', { root }),
  connectionsList: () => invoke<Array<ConnectionStatus>>('connections_list'),
  connectionConnect: (service: ConnectionService, keys: Record<string, string>) =>
    invoke<void>('connection_connect', { service, keys }),
  connectionTest: (service: ConnectionService) => invoke<void>('connection_test', { service }),
  connectionDisconnect: (service: ConnectionService) => invoke<void>('connection_disconnect', { service }),
  onConnectionsChanged: (handler: () => void) => listen<null>('connections-changed', () => handler()),
  codeSuggestionKeys: () => invoke<Array<SuggestionKey>>('code_suggestion_keys'),
  codeSuggestionKeySave: (provider: SuggestionProvider, address: string | null, key: string) =>
    invoke<void>('code_suggestion_key_save', { provider, address, key }),
  codeSuggestionKeyRemove: (provider: SuggestionProvider) => invoke<void>('code_suggestion_key_remove', { provider }),
  codeSuggestionModels: (provider: SuggestionProvider, address: string | null) =>
    invoke<SuggestionModels>('code_suggestion_models', { provider, address }),
  codeSuggestionTest: (setup: SuggestionSetup) => invoke<SuggestionAnswer>('code_suggestion_test', { setup }),
  codeSuggestionAsk: (id: number, question: SuggestionQuestion) =>
    invoke<SuggestionAnswer>('code_suggestion_ask', { id, question }),
  codeSuggestionCancel: (id: number) => invoke<void>('code_suggestion_cancel', { id }),
  // Between windows only: the main window saves the keys, and an IDE window has to hear of it.
  codeSuggestionKeysChanged: () => emit('code-suggestion-keys-changed'),
  onCodeSuggestionKeysChanged: (handler: () => void) => listen('code-suggestion-keys-changed', () => handler()),
  linearTeams: () => invoke<Array<LinearTeam>>('linear_teams'),
  linearPeople: () => invoke<Array<{ id: string; name: string; isMe: boolean }>>('linear_people'),
  // Only the channels the app was added to.
  slackChannels: () => invoke<Array<Spot>>('slack_channels'),
  slackPeople: () => invoke<Array<{ id: string; name: string }>>('slack_people'),
  linearIssues: (query: LinearQuery) => invoke<LinearPage>('linear_issues', { query }),
  // In the order of `ids`; one that is gone or out of reach is left out.
  linearIssuesRead: (ids: Array<string>) => invoke<Array<LinearIssue>>('linear_issues_read', { ids }),
  // Every GitHub remote of the project, origin first.
  prRepos: (root: string) => invoke<Array<string>>('pr_repos', { root }),
  prList: (query: PrQuery) => invoke<PrPage>('pr_list', { query }),
  prView: (repo: string, number: number) => invoke<PrDetail>('pr_view', { repo, number }),
  prFiles: (repo: string, number: number, base: string, head: string) =>
    invoke<PrFiles>('pr_files', { repo, number, base, head }),
  // null when the file does not exist at `rev`.
  prFileText: (repo: string, rev: string, path: string) => invoke<string | null>('pr_file_text', { repo, rev, path }),
  prStates: (refs: Array<PrRef>) => invoke<Array<PrBrief>>('pr_states', { refs }),
  prLabels: (repo: string) => invoke<Array<IssueLabel>>('pr_labels', { repo }),
  prReviewerCandidates: (repo: string) => invoke<Array<string>>('pr_reviewer_candidates', { repo }),
  // `root` is the project folder a checkout runs in.
  prAction: (repo: string, number: number, action: PrAction, root: string | null) =>
    invoke<{ creditsUnread: boolean }>('pr_action', { repo, number, action, root }),
  projectIcon: (root: string) => invoke<FoundIcon | null>('project_icon', { root }),
  imageDataUrl: (path: string) => invoke<string>('image_data_url', { path }),
  // `root` is the thread's folder: only files inside it are read, served to previews or opened.
  previewRead: (root: string, path: string) => invoke<PreviewInfo>('preview_read', { root, path }),
  previewFile: (path: string) => invoke<PreviewInfo>('preview_file', { path }),
  // False when it was cancelled.
  previewLoad: (path: string, onProgress: (bytes: number) => void) => {
    const channel = new Channel<number>()
    channel.onmessage = onProgress
    return invoke<boolean>('preview_load', { path, onProgress: channel })
  },
  previewCancelLoad: (path: string) => invoke<void>('preview_cancel_load', { path }),
  previewText: (path: string) => invoke<FileRead>('preview_text', { path }),
  previewDraft: (path: string, text: string | null) => invoke<void>('preview_draft', { path, text }),
  previewAllowNetwork: (path: string) => invoke<string>('preview_allow_network', { path }),
  previewTables: (path: string) => invoke<Array<DatabaseTable>>('preview_tables', { path }),
  previewRows: (path: string, query: DatabaseQuery) => invoke<DatabaseRows>('preview_rows', { path, query }),
  previewOpen: (root: string, path: string) => invoke<void>('preview_open', { root, path }),
  previewExport: (root: string, path: string, destination: string) =>
    invoke<void>('preview_export', { root, path, destination }),
  saveProjectIcon: (projectId: string, dataUrl: string) => invoke<string>('save_project_icon', { projectId, dataUrl }),
  readProjectIcon: (projectId: string) => invoke<string | null>('read_project_icon', { projectId }),
  removeProjectIcon: (projectId: string) => invoke<void>('remove_project_icon', { projectId }),
  scratchDir: (threadId: string) => invoke<string>('scratch_dir', { threadId }),
  scratchRemove: (threadId: string) => invoke<void>('scratch_remove', { threadId }),
  homeDir: () => homeDir(),
  loadState: () => invoke<unknown>('load_state'),
  saveState: (state: unknown) => invoke<void>('save_state', { state }),
  stateWasKept: () => invoke<boolean>('state_was_kept'),
  keepOldState: () => invoke<void>('keep_old_state'),
  backupState: () => invoke<string | null>('backup_state'),
  agentCancel: (runId: string) => invoke<void>('agent_cancel', { runId }),
  agentRun: (request: RunRequest, onEvent: (event: AgentEvent) => void) => {
    const channel = new Channel<AgentEvent>()
    channel.onmessage = onEvent
    return invoke<void>('agent_run', { request, onEvent: channel })
  },
  sessionOpen: (request: OpenSessionRequest, onEvent: (event: SessionEvent) => void) => {
    const channel = new Channel<SessionEvent>()
    channel.onmessage = onEvent
    return invoke<SessionInfo>('session_open', { request, onEvent: channel })
  },
  // `ownTurn` false: a bot's chat works for someone else or by itself, so what the owner always allows does not count.
  // `shared`: other people read its answers, so the owner's notes stay closed.
  // `limited`: it works for someone else, so it reads only in its own folders.
  sessionSend: (
    sessionId: string,
    messageId: string,
    text: string,
    images: Array<ImageInput>,
    turn: { ownTurn: boolean; shared: boolean; limited: boolean }
  ) => invoke<void>('session_send', { request: { sessionId, messageId, text, images, ...turn } }),
  sessionInterrupt: (sessionId: string) => invoke<void>('session_interrupt', { sessionId }),
  sessionSetOptions: (sessionId: string, options: SessionOptions) =>
    invoke<void>('session_set_options', { sessionId, options }),
  // `deviceId`: the paired device that answered, or null for this window.
  agentAnswerApproval: (
    threadId: string,
    requestId: string,
    decision: ApprovalDecision,
    reason: string | null,
    deviceId: string | null
  ) => invoke<void>('agent_answer_approval', { threadId, requestId, decision, reason, deviceId }),
  agentAnswerQuestion: (sessionId: string, requestId: string, answers: Array<string> | null) =>
    invoke<void>('agent_answer_question', { sessionId, requestId, answers }),
  agentInspectPaths: (paths: Array<string>) => invoke<Array<AttachedPath>>('agent_inspect_paths', { paths }),
  sessionRewind: (sessionId: string, beforeMessageId: string) =>
    invoke<SessionInfo>('session_rewind', { sessionId, beforeMessageId }),
  sessionFork: (sessionId: string, newSessionId: string, upToMessageId: string | null) =>
    invoke<SessionInfo>('session_fork', { sessionId, newSessionId, upToMessageId }),
  sessionSideQuestion: (sessionId: string, question: string) =>
    invoke<string>('session_side_question', { sessionId, question }),
  sessionGuessNextPrompt: (sessionId: string, messageId: string) =>
    invoke<NextPromptGuess>('session_guess_next_prompt', { sessionId, messageId }),
  sessionStopGuess: (sessionId: string) => invoke<void>('session_stop_guess', { sessionId }),
  // Fails while a turn runs. `sessionOpen` with another account moves the session the same way.
  handoffBuild: (request: HandoffRequest) => invoke<string>('handoff_build', { request }),
  sessionMoveAccount: (sessionId: string, account: AccountRef) =>
    invoke<SessionInfo>('session_move_account', { sessionId, account }),
  sessionClose: (sessionId: string) => invoke<void>('session_close', { sessionId }),
  providerCatalog: (account: AccountRef) => invoke<Catalog>('provider_catalog', { account }),
  providersKinds: () => invoke<Array<ProviderKindInfo>>('providers_kinds'),
  providersList: () => invoke<Array<ProviderInstance>>('providers_list'),
  // Runs each CLI's `--version` and reads its sign-in; `ids` null checks every instance.
  providersDetect: (ids: Array<string> | null) => invoke<Array<ProviderInstanceStatus>>('providers_detect', { ids }),
  providerCreate: (draft: ProviderInstanceDraft) => invoke<ProviderInstance>('provider_create', { draft }),
  providerUpdate: (id: string, draft: ProviderInstanceDraft) =>
    invoke<ProviderInstance>('provider_update', { id, draft }),
  // Fails for the last instance of a kind.
  providerDelete: (id: string) => invoke<void>('provider_delete', { id }),
  // Replaces the whole list; secrets go to the keychain.
  providerSetEnv: (id: string, vars: Array<ProviderEnvVarInput>) =>
    invoke<ProviderInstance>('provider_set_env', { id, vars }),
  providerSetModels: (id: string, models: ModelPrefs) =>
    invoke<ProviderInstance>('provider_set_models', { id, models }),
  // Fetches the latest versions older than `maxAgeSecs`; true when any changed, so statuses need detecting again.
  cliUpdatesCheck: (ids: Array<string> | null, maxAgeSecs: number) =>
    invoke<boolean>('cli_updates_check', { ids, maxAgeSecs }),
  cliUpdateSkip: (kind: AgentKind, version: string | null) => invoke<void>('cli_update_skip', { kind, version }),
  usageRead: (account: AccountRef) => invoke<UsageRead>('usage_read', { account }),
  // Reads the agent CLIs' logs; `refresh` re-reads new or changed files, otherwise the last scan is reused.
  usageDashboard: (range: UsageRange, provider: AgentKind | null, refresh: boolean) =>
    invoke<UsageDashboard>('usage_dashboard', { range, provider, refresh }),
  // `exclude` holds the CLI session ids of Mood Code's own threads, which are neither listed nor counted.
  cliHistorySearch: (query: string, source: CliSource | null, exclude: Array<string>) =>
    invoke<CliHistorySearch>('cli_history_search', { query, source, exclude }),
  cliHistoryTranscript: (source: CliSource, id: string) =>
    invoke<CliTranscript>('cli_history_transcript', { source, id }),
  // Refreshes the index and watches the CLIs' folders until `cliHistoryUnwatch`; `cli-history-changed` fires after.
  cliHistoryWatch: () => invoke<void>('cli_history_watch'),
  cliHistoryUnwatch: () => invoke<void>('cli_history_unwatch'),
  onCliHistoryChanged: (handler: () => void) => listen<null>('cli-history-changed', () => handler()),
  // Returns when the resume fires (Unix ms): a minute after `resetsAt`, or after now when that has passed.
  limitResumeSet: (threadId: string, resetsAt: number) => invoke<number>('limit_resume_set', { threadId, resetsAt }),
  limitResumeClear: (threadId: string) => invoke<void>('limit_resume_clear', { threadId }),
  onLimitResumeDue: (handler: (threadId: string) => void) =>
    listen<string>('limit-resume-due', (event) => handler(event.payload)),
  // Null when `root` is not a git repository.
  snapshotTake: (root: string, threadId: string, turn: number) =>
    invoke<TakenSnapshot | null>('snapshot_take', { root, threadId, turn }),
  snapshotRestore: (root: string, threadId: string, snapshot: SnapshotRef) =>
    invoke<void>('snapshot_restore', { root, threadId, snapshot }),
  snapshotTakeEnd: (root: string, threadId: string, turn: number) =>
    invoke<TurnTotals | null>('snapshot_take_end', { root, threadId, turn }),
  snapshotDiff: (root: string, threadId: string, from: SnapshotPoint, to: SnapshotPoint, limit: number) =>
    invoke<SnapshotDiff>('snapshot_diff', { root, threadId, from, to, limit }),
  snapshotPatch: (root: string, threadId: string, from: SnapshotPoint, to: SnapshotPoint, path: string) =>
    invoke<GitFilePatch | null>('snapshot_patch', { root, threadId, from, to, path }),
  snapshotsPrune: (root: string, threadId: string) => invoke<void>('snapshots_prune', { root, threadId }),
  musicState: () => invoke<MusicState>('music_state'),
  musicOpen: () => invoke<void>('music_open'),
  musicPlay: (id: string | null) => invoke<void>('music_play', { id }),
  musicPause: () => invoke<void>('music_pause'),
  musicNext: () => invoke<void>('music_next'),
  musicPrevious: () => invoke<void>('music_previous'),
  musicSeek: (seconds: number) => invoke<void>('music_seek', { seconds }),
  musicVolumeSet: (volume: number) => invoke<void>('music_volume_set', { volume }),
  musicShuffleSet: (on: boolean) => invoke<void>('music_shuffle_set', { on }),
  musicOrderSet: (ids: ReadonlyArray<string>) => invoke<void>('music_order_set', { ids }),
  musicOrderReset: () => invoke<void>('music_order_reset'),
  musicTrackSet: (id: string, on: boolean) => invoke<void>('music_track_set', { id, on }),
  musicDefaultsSet: (on: boolean) => invoke<void>('music_defaults_set', { on }),
  musicFolderSet: (folder: string | null) => invoke<void>('music_folder_set', { folder }),
  musicStop: () => invoke<void>('music_stop'),
  musicCover: (id: string) => invoke<string | null>('music_cover', { id }),
  onMusicNow: (handler: (now: MusicNow) => void) =>
    listen<MusicNow>('music-changed', (event) => handler(event.payload)),
  onMusicLibrary: (handler: () => void) => listen<null>('music-library-changed', () => handler()),
  voiceModels: () => invoke<Array<VoiceModelInfo>>('voice_models'),
  // Resolves once the download has started; `onVoiceDownload` reports the rest.
  voiceModelDownload: (id: string) => invoke<void>('voice_model_download', { id }),
  voiceDownloadStatus: () => invoke<VoiceDownload>('voice_download_status'),
  // Also clears a failed download.
  voiceDownloadCancel: () => invoke<void>('voice_download_cancel'),
  onVoiceDownload: (handler: (download: VoiceDownload) => void) =>
    listen<VoiceDownload>('voice-download', (event) => handler(event.payload)),
  voiceModelRemove: (id: string) => invoke<VoiceModelInfo>('voice_model_remove', { id }),
  voiceMicrophones: () => invoke<Array<string>>('voice_microphones'),
  voiceMicrophoneTest: (microphone: string, onLevel: (level: number) => void) => {
    const levels = new Channel<number>()
    levels.onmessage = onLevel
    return invoke<RecordingStart>('voice_microphone_test', { microphone, levels })
  },
  voiceDictationStart: (options: DictationOptions, onEvent: (event: DictationEvent) => void) => {
    const events = new Channel<DictationEvent>()
    events.onmessage = onEvent
    return invoke<RecordingStart>('voice_dictation_start', { options, events })
  },
  voiceDictationStop: (id: number) => invoke<void>('voice_dictation_stop', { id }),
  // Also ends a microphone test.
  voiceDictationCancel: (id: number) => invoke<void>('voice_dictation_cancel', { id }),
  // Null switches it off.
  dictateAnywhereSet: (config: AnywhereConfig | null) => invoke<void>('dictate_anywhere_set', { config }),
  dictateAnywhereInfo: () => invoke<AnywhereInfo>('dictate_anywhere_info'),
  onDictateAnywhereStatus: (handler: () => void) => listenHere<null>('dictate-anywhere-status', () => handler()),
  onDictateAnywhereNoModel: (handler: () => void) => listenHere<null>('dictate-anywhere-no-model', () => handler()),
  // Rust waits a second for `dictatedTextTaken` and copies the text when no answer comes.
  onDictatedText: (handler: (dictated: { id: number; text: string }) => void) =>
    listenHere<{ id: number; text: string }>('dictated-text', (event) => handler(event.payload)),
  dictatedTextTaken: (id: number, isTaken: boolean) => invoke<void>('dictated_text_taken', { id, isTaken }),
  // The pill's page may call these five and nothing else (`voice/anywhere/pill.rs`).
  voicePillWatch: (onState: (state: PillState) => void) => {
    const states = new Channel<PillState>()
    states.onmessage = onState
    return invoke<void>('voice_pill_watch', { states })
  },
  voicePillSeen: (version: number) => invoke<void>('voice_pill_seen', { version }),
  voicePillStop: () => invoke<void>('voice_pill_stop'),
  voicePillCopy: () => invoke<void>('voice_pill_copy'),
  voicePillCancel: () => invoke<void>('voice_pill_cancel'),
  // `cwd` null starts in the home folder; `shell` null or empty uses the login shell.
  terminalOpen: (
    cwd: string | null,
    shell: string | null,
    projectRoots: Array<string>,
    cols: number,
    rows: number,
    onData: (event: TerminalEvent) => void
  ) => {
    const channel = new Channel<TerminalEvent>()
    channel.onmessage = onData
    return invoke<number>('terminal_open', { cwd, shell, projectRoots, cols, rows, onData: channel })
  },
  terminalWrite: (id: number, data: string) => invoke<void>('terminal_write', { id, data }),
  terminalResize: (id: number, cols: number, rows: number) => invoke<void>('terminal_resize', { id, cols, rows }),
  terminalClose: (id: number) => invoke<void>('terminal_close', { id }),
  historySuggest: (scope: string, prefix: string) => invoke<string | null>('history_suggest', { scope, prefix }),
  historyClear: (scope: string | null) => invoke<void>('history_clear', { scope }),
  // Starting a search cancels any other running one; results stream in per file.
  searchStart: (
    id: number,
    root: string,
    query: SearchQuery,
    texts: Array<OpenText>,
    onResult: (file: SearchFile) => void,
    // Searches of one lane stop each other.
    lane: string
  ) => {
    const channel = new Channel<SearchFile>()
    channel.onmessage = onResult
    return invoke<SearchOutcome>('search_start', { lane, id, root, query, texts, onResult: channel })
  },
  searchCancel: (id: number, lane: string) => invoke<void>('search_cancel', { lane, id }),
  placesRead: (files: Array<{ path: string; ranges: Array<PlaceRange> }>, texts: Array<OpenText>) =>
    invoke<Array<SearchFile>>('places_read', { files, texts }),
  // `isFresh` looks for changed files first; without it the list from the last look is searched.
  symbolsSearch: (
    root: string,
    query: string,
    options: { isExact: boolean; isFresh: boolean },
    texts: Array<OpenText>
  ) => invoke<SymbolHits>('symbols_search', { root, query, ...options, texts }),
  symbolsInText: (path: string, text: string) => invoke<Array<ScannedSymbol>>('symbols_in_text', { path, text }),
  // `replaceCancel` stops it between two files; nothing else does.
  replaceStart: (
    id: number,
    root: string,
    query: FindQuery,
    picks: Array<ReplacePick>,
    texts: Array<OpenText>,
    onProgress: (written: number) => void,
    lane?: string
  ) => {
    const channel = new Channel<number>()
    channel.onmessage = onProgress
    return invoke<ReplaceOutcome>('replace_start', { lane, id, root, query, picks, texts, onProgress: channel })
  },
  replaceCancel: (id: number, lane?: string) => invoke<void>('replace_cancel', { lane, id }),
  replacePreview: (query: FindQuery, pick: ReplacePick, texts: Array<OpenText>) =>
    invoke<ReplacePreview>('replace_preview', { query, pick, texts }),
  // `within` limits it to matches inside those ranges; empty takes the whole text. A new `id` stops the last of `bar`.
  findInText: (bar: number, id: number, query: FindQuery, text: string, within: Array<[number, number]>) =>
    invoke<FindInText>('find_in_text', { bar, id, query, text, within }),
  replaceInText: (query: FindQuery, text: string, within: Array<[number, number]>) =>
    invoke<ReplaceInText>('replace_in_text', { query, text, within }),
  // Edits for many files from anywhere: a rename, a quick fix. A file that no longer has its `version` is left alone.
  // `askedAt` in milliseconds: a file on disk that changed since is locked.
  editsPrepare: (
    root: string,
    steps: Array<EditStep>,
    name: string | null,
    texts: Array<OpenText>,
    askedAt: number | null
  ) => invoke<PreparedEdits>('edits_prepare', { root, steps, name, texts, askedAt }),
  editsApply: (root: string, label: EditLabel, files: Array<FileEdits>, ops: Array<FileOp>, texts: Array<OpenText>) =>
    invoke<EditReport>('edits_apply', { root, label, files, ops, texts }),
  editsUndo: (id: string, texts: Array<OpenText>) => invoke<UndoReport>('edits_undo', { id, texts }),
  // The open files whose text was changed back in the editor, or that the editor did not change after all.
  editsForget: (id: string, paths: Array<string>) => invoke<void>('edits_forget', { id, paths }),
  editsRecent: (root: string) => invoke<Array<RecentEdit>>('edits_recent', { root }),
  formatResolve: (root: string, path: string, config: FormatterConfig) =>
    invoke<FormatterRoute>('format_resolve', { root, path, config }),
  formatText: (root: string, path: string, text: string, config: FormatterConfig) =>
    invoke<string>('format_text', { root, path, text, config }),
  prettierConfig: (root: string, path: string) => invoke<Record<string, unknown>>('prettier_config', { root, path }),
  formatterProject: (root: string) => invoke<Array<ProjectFormatterInfo>>('formatter_project', { root }),
  pluginsCatalog: () => invoke<Array<PluginInfo>>('plugins_catalog'),
  pluginsStatus: (ids: Array<string>) => invoke<Array<PluginStatus>>('plugins_status', { ids }),
  pluginToolInstall: (plugin: string, tool: string, onProgress: (progress: DownloadProgress) => void) => {
    const channel = new Channel<DownloadProgress>()
    channel.onmessage = onProgress
    return invoke<PluginToolStatus>('plugin_tool_install', { plugin, tool, onProgress: channel })
  },
  pluginToolRemove: (plugin: string, tool: string) => invoke<PluginToolStatus>('plugin_tool_remove', { plugin, tool }),
  pluginRemove: (plugin: string) => invoke<void>('plugin_remove', { plugin }),
  pluginsAdopt: () => invoke<Array<AdoptedTool>>('plugins_adopt'),
  pluginsLanguages: (roots: Array<string>) => invoke<Array<LanguageCount>>('plugins_languages', { roots }),
  pluginsFolderLanguages: (folder: string) => invoke<FolderLanguages>('plugins_folder_languages', { folder }),
  iconThemeLoad: (theme: string, scheme: 'dark' | 'light') =>
    invoke<IconThemeMap>('icon_theme_load', { theme, scheme }),
  userPluginsList: () => invoke<Array<UserPlugin>>('user_plugins_list'),
  userPluginInspectFolder: (path: string) => invoke<PluginReview>('user_plugin_inspect_folder', { path }),
  userPluginInspectGit: (link: string, request: string) =>
    invoke<PluginReview>('user_plugin_inspect_git', { link, request }),
  userPluginInspectCancel: (request: string) => invoke<void>('user_plugin_inspect_cancel', { request }),
  userPluginReview: (id: string) => invoke<PluginReview>('user_plugin_review', { id }),
  userPluginApprove: (token: string) => invoke<string>('user_plugin_approve', { token }),
  userPluginDiscard: (token: string) => invoke<void>('user_plugin_discard', { token }),
  userPluginSetEnabled: (id: string, enabled: boolean) => invoke<void>('user_plugin_set_enabled', { id, enabled }),
  // Null when the plugin is at its newest version.
  userPluginCheckUpdate: (id: string) =>
    invoke<{ label: string; commit: string } | null>('user_plugin_check_update', { id }),
  // Null when the update is installed; a review when the new version asks for more.
  userPluginUpdate: (id: string) => invoke<PluginReview | null>('user_plugin_update', { id }),
  userPluginReload: (id: string) => invoke<void>('user_plugin_reload', { id }),
  userPluginRemove: (id: string) => invoke<void>('user_plugin_remove', { id }),
  userPluginCheck: (id: string) => invoke<Array<PluginProblem>>('user_plugin_check', { id }),
  userPluginToolLoading: (id: string, tool: string, isLoading: boolean) =>
    invoke<void>('user_plugin_tool_loading', { id, tool, isLoading }),
  userPluginTheme: (id: string, theme: string) => invoke<Record<string, string>>('user_plugin_theme', { id, theme }),
  userPluginIconTheme: (id: string, theme: string, scheme: 'dark' | 'light') =>
    invoke<IconThemeMap>('user_plugin_icon_theme', { id, theme, scheme }),
  userPluginPrompt: (id: string, prompt: string) => invoke<string>('user_plugin_prompt', { id, prompt }),
  userPluginBot: (id: string, bot: string) => invoke<FoundPackage>('user_plugin_bot', { id, bot }),
  userPluginAutomation: (id: string, template: string) => invoke<string>('user_plugin_automation', { id, template }),
  userPluginRun: (id: string, command: string, root: string | null) =>
    invoke<PluginRun>('user_plugin_run', { id, command, root }),
  userPluginCreate: (kind: PluginTemplate, name: string, parent: string) =>
    invoke<{ id: string; path: string }>('user_plugin_create', { kind, name, parent }),
  pluginHostCall: (plugin: string, call: string, args: string, root: string | null) =>
    invoke<PluginHostReply>('plugin_host_call', { plugin, call, args, root }),
  onUserPluginsChanged: (handler: () => void) => listen('user-plugins-changed', () => handler()),
  // `server` is `plugin/tool`, for example `go/gopls`; `user:plugin/server` for one of the user's own plugins.
  lspStart: (
    place: { root: string; file: string; mainFolder: string | null },
    server: string,
    onEvent: (event: LspEvent) => void
  ) => {
    const channel = new Channel<LspEvent>()
    channel.onmessage = onEvent
    return invoke<LspStart>('lsp_start', { place, server, onEvent: channel })
  },
  lspSend: (root: string, server: string, messages: Array<string>) =>
    invoke<void>('lsp_send', { root, server, messages }),
  lspStop: (root: string, server: string) => invoke<void>('lsp_stop', { root, server }),
  lspMemory: (plugin: string) => invoke<Array<ServerMemory>>('lsp_memory', { plugin }),
  lintFile: (root: string, file: string, server: string) =>
    invoke<Array<LintDiagnostic>>('lint_file', { root, file, server }),
  projectCheck: (root: string) => invoke<ProjectCheck>('project_check', { root }),
  projectCheckStop: (root: string) => invoke<void>('project_check_stop', { root }),
  onFsChanged: (handler: (paths: Array<string>) => void) =>
    listenHere<Array<string>>('fs-changed', (event) => handler(event.payload)),
  // The index or the last commit moved, maybe without a change to a file.
  onGitChanged: (handler: () => void) => listenHere<null>('git-changed', handler),
  powerKeepAwake: (on: boolean) => invoke<void>('power_keep_awake', { on }),
  powerOnBattery: () => invoke<boolean>('power_on_battery'),
  activityRead: () => invoke<ActivitySnapshot>('activity_read'),
  activityPorts: () => invoke<Array<PortRow>>('activity_ports'),
  // Rust refuses any pid that is not under one of Mood Code's own agents, agent servers or terminals.
  activityStop: (pid: number) => invoke<void>('activity_stop', { pid }),
  activityClose: () => invoke<void>('activity_close'),
  appSetQuitMode: (mode: QuitMode) => invoke<void>('app_set_quit_mode', { mode }),
  // `volume` is 0 to 1.
  notificationSoundPlay: (sound: string, volume: number) => invoke<void>('notification_sound_play', { sound, volume }),
  notificationPermission: () => invoke<NotificationPermission>('notification_permission'),
  notificationSettingsOpen: () => invoke<void>('notification_settings_open'),
  permissionsList: () => invoke<Array<OsPermission>>('permissions_list'),
  permissionRequest: (id: OsPermissionId) => invoke<void>('permission_request', { id }),
  permissionOpenSettings: (id: OsPermissionId) => invoke<void>('permission_open_settings', { id }),
  appQuit: () => invoke<void>('app_quit'),
  onQuitRequested: (handler: () => void) => listen('quit-requested', () => handler()),
  onQuitHoldReleased: (handler: () => void) => listen('quit-hold-released', () => handler()),
  appAbout: () => invoke<AppAbout>('app_about'),
  // Null when this is the latest version.
  updateCheck: () => invoke<UpdateInfo | null>('update_check'),
  updateDownload: (onProgress: (progress: UpdateProgress) => void) => {
    const channel = new Channel<UpdateProgress>()
    channel.onmessage = onProgress
    return invoke<void>('update_download', { onProgress: channel })
  },
  // Installs the downloaded update and restarts the app; resolves only if the restart has not happened yet.
  updateInstall: () => invoke<void>('update_install'),
  // No-op off macOS. Until the first call the app keeps its built-in menu.
  menuSet: (spec: MenuSpec) => invoke<void>('menu_set', { spec }),
  onMenuCommand: (handler: (command: MenuCommand) => void) =>
    listenHere<MenuCommand>('menu-command', (event) => handler(event.payload)),
  traySet: (spec: TraySpec) => invoke<void>('tray_set', { spec }),
  // A thread id from the menu bar icon's list, or null for Open Inbox.
  onTrayOpen: (handler: (threadId: string | null) => void) =>
    listenHere<string | null>('tray-open', (event) => handler(event.payload)),
  windowClose: () => invoke<void>('window_close'),
  windowShow: () => invoke<void>('window_show'),
  windowLabel: () => getCurrentWebviewWindow().label,
  ideWindowOpen: (key: string, title: string) => invoke<void>('ide_window_open', { key, title }),
  ideWindowReveal: (key: string, path: string, line: number | null, column: number | null) =>
    invoke<boolean>('ide_window_reveal', { key, path, line, column }),
  onIdeReveal: (handler: (reveal: IdeReveal) => void) =>
    listenHere<IdeReveal>('ide-reveal', (event) => handler(event.payload)),
  windowShowSettings: (section: string | null) => invoke<void>('window_show_settings', { section }),
  onOpenSettings: (handler: (section: string | null) => void) =>
    listenHere<string | null>('open-settings', (event) => handler(event.payload)),
  windowShowPage: (page: string) => invoke<void>('window_show_page', { page }),
  onOpenPage: (handler: (page: string) => void) => listenHere<string>('open-page', (event) => handler(event.payload)),
  // Reaches every window, the sender included; the payload names its source.
  stateSyncSend: (payload: StateSync) => emit('state-sync', payload),
  onStateSync: (handler: (payload: StateSync) => void) =>
    listen<StateSync>('state-sync', (event) => handler(event.payload)),
  pomodoroStateSend: (payload: PomodoroShared) => emit('pomodoro-state', payload),
  onPomodoroState: (handler: (payload: PomodoroShared) => void) =>
    listen<PomodoroShared>('pomodoro-state', (event) => handler(event.payload)),
  pomodoroMessageSend: (payload: PomodoroMessage) => emit('pomodoro-message', payload),
  onPomodoroMessage: (handler: (payload: PomodoroMessage) => void) =>
    listen<PomodoroMessage>('pomodoro-message', (event) => handler(event.payload)),
  inUseSend: (payload: InUse) => emit('in-use', payload),
  onInUse: (handler: (payload: InUse) => void) => listen<InUse>('in-use', (event) => handler(event.payload)),
  onWindowCloseRequested: (handler: (event: { preventDefault: () => void }) => void | Promise<void>) =>
    getCurrentWebviewWindow().onCloseRequested(handler),
  windowDestroy: () => getCurrentWebviewWindow().destroy(),
  schedulerSync: (entries: Array<ScheduleEntry>) => invoke<Array<ScheduleProblem>>('scheduler_sync', { entries }),
  // Bots' schedule triggers, kept apart from the automations so neither sync replaces the other.
  schedulerSyncTriggers: (entries: Array<ScheduleEntry>) => invoke<void>('scheduler_sync_triggers', { entries }),
  // Rejects with a message when a custom cron pattern is invalid; empty for a manual repeat.
  schedulePreview: (repeat: Repeat, count: number) => invoke<Array<number>>('schedule_preview', { repeat, count }),
  // Creates the folder with an empty INSTRUCTIONS.md when missing and starts watching it.
  scheduleDir: (scheduleId: string) => invoke<string>('schedule_dir', { scheduleId }),
  scheduleFiles: (scheduleId: string) => invoke<ScheduleFiles>('schedule_files', { scheduleId }),
  scheduleWriteInstructions: (scheduleId: string, text: string) =>
    invoke<void>('schedule_write_instructions', { scheduleId, text }),
  // With `shown` it stops when either text is another one.
  scheduleResolveProposal: (scheduleId: string, apply: boolean, shown: ScheduleFiles | null = null) =>
    invoke<void>('schedule_resolve_proposal', { scheduleId, apply, shown }),
  // True when a kept draft became the proposal.
  scheduleFinishDraft: (scheduleId: string, keep: boolean) =>
    invoke<boolean>('schedule_finish_draft', { scheduleId, keep }),
  scheduleRemove: (scheduleId: string) => invoke<void>('schedule_remove', { scheduleId }),
  // Reads ~/.claude/scheduled-tasks/*/SKILL.md; never writes there.
  automationSync: (watches: Array<AutomationWatch>) => invoke<void>('automation_sync', { watches }),
  automationEventsTake: () => invoke<Array<AutomationEvent>>('automation_events_take'),
  automationEventsDone: (ids: Array<string>) => invoke<void>('automation_events_done', { ids }),
  automationStatus: () => invoke<AutomationStatus>('automation_status'),
  automationTokenNew: (scheduleId: string) => invoke<string>('automation_token_new', { scheduleId }),
  automationPrompt: (parts: PromptParts) =>
    invoke<{ startedBy: string | null; text: string }>('automation_prompt', { parts }),
  automationTestEvent: (scheduleId: string, trigger: GithubWatch) =>
    invoke<AutomationEvent>('automation_test_event', { scheduleId, trigger }),
  automationCheck: (folder: string, command: string, timeoutSecs: number) =>
    invoke<CheckResult>('automation_check', { folder, command, timeoutSecs }),
  jobCheckRun: (runId: string, folder: string, command: string, limitSecs: number, commit: CheckedCommit | null) =>
    invoke<JobCheckResult>('job_check_run', { runId, folder, command, limitSecs, commit }),
  jobCheckStop: (runId: string) => invoke<void>('job_check_stop', { runId }),
  jobCheckSuggest: (folder: string) => invoke<Array<CheckSuggestion>>('job_check_suggest', { folder }),
  jobChanges: (folder: string, base: string, reading: JobReading, command: string | null) =>
    invoke<JobChanges>('job_changes', { folder, base, reading, command }),
  jobIsOnBase: (folder: string, branch: string, start: string) =>
    invoke<boolean>('job_is_on_base', { folder, branch, start }),
  jobStart: (folder: string, base: string | null, threadId: string | null) =>
    invoke<string | null>('job_start', { folder, base, threadId }),
  jobCommit: (worktree: string, branch: string, message: string) =>
    invoke<JobCommitted>('job_commit', { worktree, branch, message }),
  jobHolds: (folder: string, commit: string) => invoke<boolean>('job_holds', { folder, commit }),
  jobFingerprint: (worktree: string) => invoke<string | null>('job_fingerprint', { worktree }),
  jobRisk: (root: string, from: string, commit: string) => invoke<Array<JobRisk>>('job_risk', { root, from, commit }),
  jobReportSave: (jobId: string, text: string) => invoke<void>('job_report_save', { jobId, text }),
  jobReportRead: (jobId: string) => invoke<string>('job_report_read', { jobId }),
  jobReportRemove: (jobId: string) => invoke<void>('job_report_remove', { jobId }),
  // `base` is the branch a landing branch goes into; null when the target is no landing branch.
  jobLandLook: (
    root: string,
    worktree: string | null,
    branch: string,
    target: string,
    start: string | null,
    base: string | null
  ) => invoke<LandLook>('job_land_look', { root, worktree, branch, target, start, base }),
  jobLandUpdate: (worktree: string, branch: string, target: string, onto: string) =>
    invoke<LandUpdated>('job_land_update', { worktree, branch, target, onto }),
  jobLandMove: (root: string, target: string, from: string, commit: string, tree: string | null) =>
    invoke<LandMoved>('job_land_move', { root, target, from, commit, tree }),
  jobLandRecover: (root: string, target: string, from: string, to: string) =>
    invoke<LandRecovered>('job_land_recover', { root, target, from, to }),
  jobLandUndo: (root: string, target: string, from: string, to: string, keep: Array<[string, string]>) =>
    invoke<LandUndone>('job_land_undo', { root, target, from, to, keep }),
  jobLandingStart: (root: string, branch: string, base: string) =>
    invoke<{ branch: string; commit: string }>('job_landing_start', { root, branch, base }),
  jobLandingRefresh: (root: string, projectId: string, branch: string, target: string) =>
    invoke<LandUpdated>('job_landing_refresh', { root, projectId, branch, target }),
  jobBranchDelete: (root: string, branch: string, commit: string) =>
    invoke<boolean>('job_branch_delete', { root, branch, commit }),
  jobCommits: (root: string, base: string, tip: string) =>
    invoke<Array<JobCommitLine>>('job_commits', { root, base, tip }),
  jobDiffFiles: (root: string, from: string, to: string) => invoke<Array<PrFile>>('job_diff_files', { root, from, to }),
  jobFileAt: (root: string, commit: string, path: string) =>
    invoke<string | null>('job_file_at', { root, commit, path }),
  jobReviewOpen: (threadId: string, folder: string, commits: [string, string] | null, files: Array<string>) =>
    invoke<JobReviewPlace>('job_review_open', { threadId, folder, commits, files }),
  jobReviewClose: (threadId: string) => invoke<void>('job_review_close', { threadId }),
  automationRules: (scheduleId: string) => invoke<Array<StandingRule>>('automation_rules', { scheduleId }),
  automationRulesClear: (scheduleId: string) => invoke<null>('automation_rules_clear', { scheduleId }),
  automationRuleRemove: (scheduleId: string, ruleId: string) =>
    invoke<Array<StandingRule>>('automation_rule_remove', { scheduleId, ruleId }),
  automationRuleOffers: (sessionId: string, requestId: string) =>
    invoke<Array<RuleKind>>('automation_rule_offers', { sessionId, requestId }),
  automationAllowAlways: (threadId: string, requestId: string, rule: RuleKind) =>
    invoke<void>('automation_allow_always', { threadId, requestId, rule }),
  automationPropose: (tool: string, args: Record<string, unknown>, own: string | null) =>
    invoke<{ id: string; change: AutomationChange }>('automation_propose', { tool, args, own }),
  automationProposalAnswer: (proposalId: string, allow: boolean) =>
    invoke<AutomationChange | null>('automation_proposal_answer', { proposalId, allow }),
  scheduleImportList: () => invoke<Array<ImportableTask>>('schedule_import_list'),
  // Also (re)starts watching the skill folders that exist; `skills-changed` fires when one changes.
  skillsScan: (projects: Array<SkillProjectRef>) => invoke<SkillScan>('skills_scan', { projects }),
  skillsUnwatch: () => invoke<void>('skills_unwatch'),
  // Null undo id: the Trash did not say where it put the folder, so it can't be undone from the app.
  skillsDelete: (dir: string, links: Array<string>) =>
    invoke<{ undoId: string | null }>('skills_delete', { dir, links }),
  skillsUndoDelete: (id: string) => invoke<void>('skills_undo_delete', { id }),
  // Null project is the home folder. Downloads into a temp folder that lives until install or discard.
  skillsInspect: (link: string, project: string | null) => invoke<SkillInspection>('skills_inspect', { link, project }),
  skillsInstall: (id: string, keys: Array<string>, project: string | null, replace: boolean) =>
    invoke<Array<string>>('skills_install', { id, keys, project, replace }),
  skillsDiscard: (id: string) => invoke<void>('skills_discard', { id }),
  onSkillsChanged: (handler: () => void) => listen<null>('skills-changed', () => handler()),
  hubAgents: () => invoke<HubAgents>('hub_agents'),
  hubSyncCheck: () => invoke<SyncCheck>('hub_sync_check'),
  // Plans hold no writes; only `hubSyncApply` with the plan's id writes, after the user approved it.
  hubSyncPlan: (kinds: Array<ProblemKind>) => invoke<SyncPlan>('hub_sync_plan', { kinds }),
  hubMcpPlan: (server: McpServer, agents: Array<HubAgentId>) => invoke<SyncPlan>('hub_mcp_plan', { server, agents }),
  hubSyncApply: (id: string) => invoke<Array<OpResult>>('hub_sync_apply', { id }),
  hubFiles: (section: HubSection, projects: Array<SkillProjectRef>) =>
    invoke<Array<FileGroup>>('hub_files', { section, projects }),
  hubRead: (path: string) => invoke<HubText>('hub_read', { path }),
  hubVersion: (path: string) => invoke<string>('hub_version', { path }),
  hubWrite: (path: string, text: string, base: string) => invoke<WriteOutcome>('hub_write', { path, text, base }),
  hubRestore: (path: string, backup: string) => invoke<WriteOutcome>('hub_restore', { path, backup }),
  hubSkillFiles: (dir: string) => invoke<Array<string>>('hub_skill_files', { dir }),
  hubSkillCreate: (name: string) => invoke<string>('hub_skill_create', { name }),
  hubHookTest: (command: string, event: string, timeout: number | null) =>
    invoke<HookTest>('hub_hook_test', { command, event, timeout }),
  hubHooksOff: (path: string) => invoke<Array<OffHook>>('hub_hooks_off', { path }),
  hubHooksOffSet: (path: string, hooks: Array<OffHook>) => invoke<void>('hub_hooks_off_set', { path, hooks }),
  hubMcpList: () => invoke<Array<McpRow>>('hub_mcp_list'),
  // Watches every registry file; `hub-changed` carries the paths that changed.
  hubWatch: () => invoke<void>('hub_watch'),
  hubUnwatch: () => invoke<void>('hub_unwatch'),
  onHubChanged: (handler: (paths: Array<string>) => void) =>
    listen<Array<string>>('hub-changed', (event) => handler(event.payload)),
  onScheduleFired: (handler: (fire: ScheduleFire) => void) =>
    listen<ScheduleFire>('schedule-fired', (event) => handler(event.payload)),
  onAutomationEvents: (handler: () => void) => listen('automation-events', () => handler()),
  onAutomationStatus: (handler: () => void) => listen('automation-status', () => handler()),
  onScheduleFilesChanged: (handler: (scheduleId: string) => void) =>
    listen<string>('schedule-files-changed', (event) => handler(event.payload)),
  // Null puts the vault back at its default, ~/.mood-code/vault.
  memoryConfigure: (vaultDir: string | null) => invoke<void>('memory_configure', { vaultDir }),
  // Whether another project may ask this one now. `unknown` also stands for one that is closed.
  memoryCheckAsked: (path: string) => invoke<AskedProject>('memory_check_asked', { path }),
  // Answers with where each path really leads.
  memorySetAccess: (access: MemoryAccess, closed: ClosedFolders) =>
    invoke<Array<{ path: string; real: string }>>('memory_set_access', { access, closed }),
  // The names of the closed projects inside this folder.
  memoryClosedInside: (path: string) => invoke<Array<string>>('memory_closed_inside', { path }),
  memoryVault: () => invoke<string>('memory_vault'),
  memoryNotes: () => invoke<Array<MemoryNote>>('memory_notes'),
  // Project path → its vault folder; a project that never ran a thread with memory is missing.
  memoryProjectFolders: (paths: Array<string>) => invoke<Record<string, string>>('memory_project_folders', { paths }),
  // Moves the note to the Trash; the change's undo writes it back.
  memoryDelete: (path: string) => invoke<MemoryChange>('memory_delete', { path }),
  memoryUndo: (undo: MemoryUndo) => invoke<void>('memory_undo', { undo }),
  // These three resolve to the note's path, which changes with a new title or folder.
  memoryCreate: (folder: MemoryFolder, note: MemoryNoteInput) => invoke<string>('memory_create', { folder, note }),
  memorySave: (path: string, note: MemoryNoteInput) => invoke<MemorySaved>('memory_save', { path, note }),
  memoryMove: (path: string, folder: MemoryFolder) => invoke<MemorySaved>('memory_move', { path, folder }),
  // The texts of the note at `path`, not saved yet, with the links another note's rename changes.
  memoryFollowRename: (path: string, from: string, to: string, texts: Array<string>) =>
    invoke<Array<string>>('memory_follow_rename', { path, from, to, texts }),
  memoryTurnBack: (before: string, after: string, texts: Array<string>) =>
    invoke<Array<string>>('memory_turn_back', { before, after, texts }),
  memoryGraph: () => invoke<MemoryGraph>('memory_graph'),
  memoryBacklinks: (path: string) => invoke<Array<MemoryBacklink>>('memory_backlinks', { path }),
  // `wiki` is a `[[…]]` link, looked up by path or name; otherwise `target` is a path relative to `from`'s folder.
  memoryResolve: (from: string, target: string, wiki: boolean) =>
    invoke<string | null>('memory_resolve', { from, target, wiki }),
  memoryLink: (path: string, related: string) => invoke<MemoryChange>('memory_link', { path, related }),
  memoryChanges: () => invoke<Array<MemoryRecentChange>>('memory_changes'),
  // Resolves to the undone change's undo record, so the thread's line can show it as undone too.
  memoryUndoChange: (id: string) => invoke<MemoryUndo>('memory_undo_change', { id }),
  threadTitle: (request: TitleRequest) => invoke<string>('thread_title', { request }),
  // Runs the curator once; resolves to the changes it made, usually none.
  memoryCurate: (request: CurateRequest) => invoke<Array<MemoryChange>>('memory_curate', { request }),
  memoryDraftSoul: (request: SoulDraftRequest) => invoke<MemoryChange | null>('memory_draft_soul', { request }),
  // `base` is the text the editor opened with, so parts an agent changed since are kept.
  memorySaveSoul: (path: string, base: string, body: string) => invoke<void>('memory_save_soul', { path, base, body }),
  botsList: () => invoke<Array<Bot>>('bots_list'),
  botsCreate: (settings: BotSettings, contents: BotContents) => invoke<Bot>('bots_create', { settings, contents }),
  // A new name gives a new handle, and the bot's folder moves with it.
  botsUpdate: (id: string, settings: BotSettings) => invoke<Bot>('bots_update', { id, settings }),
  botsSetPaused: (id: string, paused: boolean) => invoke<void>('bots_set_paused', { id, paused }),
  // Moves the soul and memory to the Trash; the home folder stays.
  botsDelete: (id: string) => invoke<void>('bots_delete', { id }),
  botsFiles: (id: string) => invoke<Array<BotFile> | null>('bots_files', { id }),
  // `from` null starts a new folder.
  botsFolderRestore: (id: string, from: string | null) => invoke<void>('bots_folder_restore', { id, from }),
  botsReadFile: (id: string, name: string) => invoke<string>('bots_read_file', { id, name }),
  // With `base`, a file that changed on disk since it was read is refused ("… changed on disk") instead of replaced.
  botsWriteFile: (id: string, name: string, text: string, base: string | null) =>
    invoke<void>('bots_write_file', { id, name, text, base }),
  // The text needs a description in its front matter; a taken name is refused.
  botsSkillAdd: (id: string, skill: NamedText) => invoke<void>('bots_skill_add', { id, skill }),
  // Moves the skill's folder to the Trash.
  botsSkillRemove: (id: string, name: string) => invoke<void>('bots_skill_remove', { id, name }),
  // Everything the bot could share, its memory included; write only what the owner saw and picked.
  botsPackage: (id: string) => invoke<BotPackage>('bots_package', { id }),
  botsPackageWrite: (bot: BotPackage, path: string) => invoke<void>('bots_package_write', { package: bot, path }),
  botsPackageRead: (path: string) => invoke<FoundPackage>('bots_package_read', { path }),
  // Public https only, checked again on every redirect; GitHub and Gist pages are turned into their raw file.
  botsPackageFetch: (link: string) => invoke<FoundPackage>('bots_package_fetch', { link }),
  onBotsChanged: (handler: () => void) => listen<null>('bots-changed', () => handler()),
  // Rust checks the draft: a real schedule, a prompt, one of the bot's projects. `starter` leaves the bot's list with it.
  botsTriggerCreate: (
    botId: string,
    draft: TriggerDraft,
    starter: StarterTrigger | null,
    proposal: TriggerProposal | null
  ) => invoke<Trigger>('bots_trigger_create', { botId, draft, starter, proposal }),
  botsPullRequestRepo: (botId: string, projectId: string) =>
    invoke<string>('bots_pull_request_repo', { botId, projectId }),
  botsTriggerUpdate: (botId: string, triggerId: string, draft: TriggerDraft) =>
    invoke<Trigger>('bots_trigger_update', { botId, triggerId, draft }),
  // Refused when the trigger is no longer the one that was `read`.
  botsTriggerApprove: (botId: string, triggerId: string, read: Trigger | null) =>
    invoke<Trigger>('bots_trigger_approve', { botId, triggerId, read }),
  botsTriggerArgs: (args: unknown) => invoke<TriggerFields>('bots_trigger_args', { args }),
  // Its event as it would arrive now: the newest one on GitHub that fits, or made-up values.
  botsTriggerTest: (botId: string, triggerId: string) =>
    invoke<GithubRequest>('bots_trigger_test', { botId, triggerId }),
  botsStarterDrop: (botId: string, starter: StarterTrigger) => invoke<Bot>('bots_starter_drop', { botId, starter }),
  // One value that changes with the bot's projects and repositories; null when it has neither.
  botsLookState: (botId: string) => invoke<string | null>('bots_look_state', { botId }),
  botsTriggerSetEnabled: (botId: string, triggerId: string, enabled: boolean) =>
    invoke<Trigger>('bots_trigger_set_enabled', { botId, triggerId, enabled }),
  botsTriggerDelete: (botId: string, triggerId: string) => invoke<void>('bots_trigger_delete', { botId, triggerId }),
  onBotTriggerFired: (handler: (fire: ScheduleFire) => void) =>
    listen<ScheduleFire>('bot-trigger-fired', (event) => handler(event.payload)),
  // Rust checks every login and repository and caps each person at the bot's access for others.
  botsAccessSave: (id: string, draft: AccessDraft) => invoke<Bot>('bots_access_save', { id, draft }),
  // By bot id.
  botsGithubStatus: () => invoke<Record<string, ChannelStatus>>('bots_github_status'),
  botsGithubCheckNow: () => invoke<void>('bots_github_check_now'),
  onBotsGithubChanged: (handler: () => void) => listen<null>('bots-github-changed', () => handler()),
  // Newest first.
  botsActivity: (botId: string) => invoke<Array<BotActivity>>('bots_activity', { botId }),
  // They stay queued until `botsRequestsDone`, so a quit in between loses none.
  botsRequestsTake: () => invoke<Array<GithubRequest>>('bots_requests_take'),
  botsRequestsDone: (ids: Array<string>) => invoke<void>('bots_requests_done', { ids }),
  onBotRequests: (handler: () => void) => listen<null>('bot-requests', () => handler()),
  // `text` null when the turn did not finish; posts only once per request. Resolves to the comment's URL.
  // Tells the person who asked that others are before them.
  botsGithubQueued: (requestId: string) => invoke<void>('bots_github_queued', { requestId }),
  // `note` is what Mood Code adds about the work, which is never shortened.
  botsGithubReply: (requestId: string, text: string | null, note: string | null) =>
    invoke<string | null>('bots_github_reply', { requestId, text, note }),
  // By service, and missing before its first look.
  botsServiceStatus: () => invoke<Partial<Record<ConnectionService, ServiceStatus>>>('bots_service_status'),
  // They stay queued until `botsServiceRequestsDone`.
  botsServiceRequests: () => invoke<Array<ServiceRequest>>('bots_service_requests'),
  botsServiceRequestsDone: (ids: Array<string>) => invoke<void>('bots_service_requests_done', { ids }),
  // The runs that still go. Every other request Rust handed over was lost, and is answered as failed.
  botsServiceRequestsKnown: (ids: Array<string>) => invoke<void>('bots_service_requests_known', { ids }),
  // `text` null when the run did not finish. Posts once per request.
  botsServiceReply: (requestId: string, text: string | null, note: string | null) =>
    invoke<SentAnswer>('bots_service_reply', { requestId, text, note }),
  botsWorkEnd: (botId: string, triggerId: string, place: WorkPlace, about: WorkAbout) =>
    invoke<WorkEnd>('bots_work_end', { botId, triggerId, place, about }),
  remoteStatus: () => invoke<RemoteStatus>('remote_status'),
  // Saves remote.json and starts, restarts or stops the server to match.
  remoteConfigure: (patch: RemoteConfigPatch) => invoke<RemoteStatus>('remote_configure', { patch }),
  remotePairStart: (kind: RemoteDeviceKind) => invoke<RemotePairStart>('remote_pair_start', { kind }),
  remotePairCancel: () => invoke<void>('remote_pair_cancel'),
  // False when the phone stopped waiting before the answer.
  remotePairAnswer: (requestId: string, allow: boolean) => invoke<boolean>('remote_pair_answer', { requestId, allow }),
  remoteRevoke: (deviceId: string) => invoke<void>('remote_revoke', { deviceId }),
  remoteResetKey: () => invoke<void>('remote_reset_key'),
  // Attaching again replaces the channel; until a page attaches, phones get desktopNotReady.
  remoteAttach: (onMessage: (message: RemoteBridgeMessage) => void) => {
    const channel = new Channel<RemoteBridgeMessage>()
    channel.onmessage = onMessage
    return invoke<void>('remote_attach', { onMessage: channel })
  },
  remoteReply: (dispatchId: number, outcome: Outcome) => invoke<void>('remote_reply', { dispatchId, outcome }),
  threadsAttach: (onCall: (call: ThreadToolCall) => void) => {
    const channel = new Channel<ThreadToolCall>()
    channel.onmessage = onCall
    return invoke<void>('threads_attach', { onCall: channel })
  },
  // False when the call had already timed out on the agent's side.
  threadsReply: (callId: number, reply: ThreadToolReply) => invoke<boolean>('threads_reply', { callId, reply }),
  threadsPlan: (request: SubThreadPlanRequest) => invoke<SubThreadPlan>('threads_plan', { request }),
  threadsResult: (request: SubThreadResultRequest) => invoke<SubThreadResultPost>('threads_result', { request }),
  threadsApproval: (query: CoordinatorApprovalQuery) =>
    invoke<CoordinatorApprovalView | null>('threads_approval', { query }),
  threadsApprove: (query: CoordinatorApprovalQuery, decision: 'allow' | 'deny', reason: string) =>
    invoke<CoordinatorApprovalVerdict>('threads_approve', { query, decision, reason }),
  threadsCheck: () => invoke<ThreadToolsCheck>('threads_check'),
  remotePublish: (events: Array<RemoteEvent>, forWatchers: Array<{ threadId: string; event: RemoteEvent }> = []) =>
    invoke<void>('remote_publish', { events, forWatchers }),
  remotePush: (event: PushEvent, target: PushTarget) => invoke<void>('remote_push', { event, target }),
  remoteFileList: (root: string, path: string) => invoke<Outcome>('remote_file_list', { root, path }),
  remoteFileRead: (root: string, path: string, maxBytes: number | null) =>
    invoke<Outcome>('remote_file_read', { root, path, maxBytes }),
  remoteFilePiece: (root: string, path: string, offset: number, maxBytes: number | null) =>
    invoke<Outcome>('remote_file_piece', { root, path, offset, maxBytes }),
  remoteDatabaseTables: (root: string, path: string) => invoke<Outcome>('remote_database_tables', { root, path }),
  remoteDatabaseRows: (root: string, path: string, query: DatabaseQuery) =>
    invoke<Outcome>('remote_database_rows', { root, path, query }),
  remoteFileWrite: (root: string, path: string, text: string, expected?: FileExpected, keepLineEndings?: boolean) =>
    invoke<Outcome>('remote_file_write', { root, path, text, expected, keepLineEndings }),
  remoteFileCreate: (root: string, path: string, directory: boolean) =>
    invoke<Outcome>('remote_file_create', { root, path, directory }),
  remoteFileRename: (root: string, path: string, name: string) =>
    invoke<Outcome>('remote_file_rename', { root, path, name }),
  remoteFileTrash: (root: string, paths: Array<string>) => invoke<Outcome>('remote_file_trash', { root, paths }),
  remoteFileTransfer: (root: string, paths: Array<string>, folder: string, mode: FileTransferMode) =>
    invoke<Outcome>('remote_file_transfer', { root, paths, folder, mode }),
  // Changes go to that device's connection as `filesChanged` until it unwatches or disconnects.
  remoteFilesWatch: (deviceId: string, projectId: string, root: string) =>
    invoke<Outcome>('remote_files_watch', { deviceId, projectId, root }),
  remoteFilesUnwatch: (deviceId: string, projectId: string) =>
    invoke<void>('remote_files_unwatch', { deviceId, projectId }),
  // Rejects unless the folder, relative to home, is a real folder inside it.
  remoteProjectChoices: (path: string) => invoke<Outcome>('remote_project_choices', { path }),
  remoteProjectFolder: (path: string) => invoke<string>('remote_project_folder', { path }),
  remoteMirrorFolder: (projectId: string) => invoke<string>('remote_mirror_folder', { projectId }),
  // The ids phones use for an environment's terminals; null once too many are relayed.
  remoteTerminalRelay: (environmentId: string, terminalIds: Array<string>) =>
    invoke<Array<number | null>>('remote_terminal_relay', { environmentId, terminalIds }),
  onRemoteChanged: (handler: () => void) => listen('remote-changed', () => handler()),
  environmentsList: () => invoke<Array<Environment>>('environments_list'),
  environmentsAttach: (onMessage: (message: EnvironmentMessage) => void) => {
    const channel = new Channel<EnvironmentMessage>()
    channel.onmessage = onMessage
    return invoke<Array<Environment>>('environments_attach', { onMessage: channel })
  },
  // `host` is a host, host:port or a pasted desktop pairing link (then `code` is ignored).
  environmentProbe: (host: string, code: string) => invoke<EnvironmentProbe>('environment_probe', { host, code }),
  // Resolves once the other computer allowed it, or rejects; it waits up to a minute for Allow.
  environmentPair: (probe: EnvironmentProbe) => invoke<Environment>('environment_pair', { probe }),
  environmentPairCancel: () => invoke<void>('environment_pair_cancel'),
  environmentSshHosts: () => invoke<Array<SshHost>>('environment_ssh_hosts'),
  // Runs ssh with the user's agent and config; starts Mood Code there when it is not running.
  environmentSshProbe: (host: string, user: string, port: number | null) =>
    invoke<SshProbe>('environment_ssh_probe', { host, user, port }),
  environmentSshPair: (probe: SshProbe) => invoke<Environment>('environment_ssh_pair', { probe }),
  environmentRename: (id: string, name: string) => invoke<void>('environment_rename', { id, name }),
  environmentRemove: (id: string) => invoke<boolean>('environment_remove', { id }),
  environmentReconnect: (id: string) => invoke<void>('environment_reconnect', { id }),
  environmentRequest: (id: string, command: Command) => invoke<Outcome>('environment_request', { id, command }),
  environmentSyncOut: (request: SyncRequest) => invoke<SyncOutReport>('environment_sync_out', request),
  environmentSyncBack: (request: SyncRequest) => invoke<SyncBackReport>('environment_sync_back', request),
  environmentSyncAbandon: (id: string, projectId: string, turnId: string) =>
    invoke<void>('environment_sync_abandon', { id, projectId, turnId }),
  // Over SSH only: resolves with the version the other app is installing, or null when it is already up to date.
  environmentUpdate: (id: string) => invoke<string | null>('environment_update', { id })
}
