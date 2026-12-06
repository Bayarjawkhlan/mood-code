import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

export type DirEntry = { name: string; path: string; isDir: boolean; isIgnored: boolean }

// `code` is git's two-column status, index then work tree: 'M ', ' M', 'MM', '??'.
export type GitFile = { path: string; code: string }
export type GitStatus = { isRepo: boolean; branch: string | null; files: Array<GitFile> }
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
}
// `defaultBranch`: what the remote's HEAD points at, else a local main or master.
export type GitBranches = { current: string | null; defaultBranch: string | null; branches: Array<GitBranch> }
export type GitFileVersions = { original: string | null; modified: string | null }
export type GitCommitResult = { hash: string; summary: string }
export type GitPushResult = { branch: string; remote: string; setUpstream: boolean }
export type GhStatus = { installed: boolean; authenticated: boolean }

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
export type IssueComment = { author: string | null; body: string; createdAt: string; url: string }
export type IssueDetail = {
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

export type AgentKind = 'claude' | 'codex'
export type Access = 'supervised' | 'autoEdits' | 'auto' | 'full'
export type ApprovalKind = 'command' | 'fileChange' | 'tool'
export type ApprovalDecision = 'once' | 'session' | 'deny'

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
// passed back exactly as `accountInspect` returned it (the CLIs hash the string).
export type AccountRef = { provider: AgentKind; configDir: string | null }

export type Account = AccountRef & {
  id: string
  label: string
  email: string | null
  plan: string | null
  signedIn: boolean
  signInCommand: string | null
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

export type Usage = { windows: Array<UsageWindow>; fetchedAt: number; source: 'api' | 'cli' }

export type UsageRead =
  | { type: 'fresh'; usage: Usage }
  | { type: 'notSignedIn' }
  | { type: 'tokenExpired' }
  | { type: 'keychainDenied' }

export type VoiceModelStatus = { installed: boolean; sizeBytes: number | null; path: string | null }
export type VoiceDownloadProgress = { downloaded: number; total: number }

export type SessionOptions = {
  model: string | null
  effort: string | null
  fast: boolean
  ultracode: boolean
  access: Access
  // Absolute folders outside the working folder the agent may read; applied from the next turn.
  extraDirs: Array<string>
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
export type AttachedPath = { path: string; name: string; isDir: boolean; image: ImageInput | null }

export type SubagentStatus = 'running' | 'done' | 'failed' | 'stopped'

export type SessionEvent =
  | { type: 'started'; providerSessionId: string }
  | { type: 'textDelta'; text: string; parentToolUseId: string | null }
  | { type: 'text'; text: string; parentToolUseId: string | null }
  | { type: 'tool'; id: string; name: string; detail: string; parentToolUseId: string | null }
  | { type: 'toolResult'; id: string; output: string; isError: boolean }
  | { type: 'subagent'; id: string; name: string; description: string; status: SubagentStatus }
  | { type: 'turnDone'; ok: boolean; stopped: boolean; costUsd: number | null; durationMs: number | null }
  | { type: 'usage'; account: AccountRef; windows: Array<UsageWindow> }
  | { type: 'notice'; message: string }
  | { type: 'error'; message: string }
  | { type: 'approvalRequested'; requestId: string; kind: ApprovalKind; tool: string; detail: string }
  // `decision` null: the request went away unanswered (the turn ended or the CLI withdrew it).
  | { type: 'approvalResolved'; requestId: string; decision: ApprovalDecision | null }
  | { type: 'exited' }

export type OpenSessionRequest = {
  sessionId: string
  account: AccountRef
  cwd: string
  resumeId: string | null
  pendingStart: PendingStart | null
  options: SessionOptions
}

export type CatalogModel = {
  id: string
  displayName: string
  description: string
  efforts: Array<string>
  defaultEffort: string | null
  supportsFast: boolean
}
export type CatalogCommand = { name: string; description: string; argumentHint: string }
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

export type FormatterKind =
  | 'projectPrettier'
  | 'projectBiome'
  | 'bundledPrettier'
  | 'rustfmt'
  | 'gofmt'
  | 'ruff'
  | 'none'
export type FormatterResolution = { kind: FormatterKind; available: boolean }
export type FormatterTool = 'ruff' | 'gofmt' | 'rustfmt'
export type MissingFormatter = { tool: FormatterTool; language: string }
export type FormatterInstallProgress = { line: string }
// `format_text` rejects with this object instead of a plain string.
export type FormatError =
  | { type: 'unsupported'; kind: FormatterKind }
  | { type: 'missing'; kind: FormatterKind }
  | { type: 'failed'; kind: FormatterKind; message: string }
  | { type: 'timedOut'; kind: FormatterKind }

export type SearchQuery = {
  pattern: string
  matchCase: boolean
  wholeWord: boolean
  isRegex: boolean
  include: Array<string>
  exclude: Array<string>
}
// `column`, `length` and `previewColumn` count UTF-16 code units; `line` is 1-based.
export type SearchMatch = { line: number; column: number; length: number; preview: string; previewColumn: number }
export type SearchFile = { path: string; matches: Array<SearchMatch> }
export type SearchSummary = { files: number; matches: number; limited: boolean; cancelled: boolean }

export const ipc = {
  listDir: (path: string) => invoke<Array<DirEntry>>('list_dir', { path }),
  listFiles: (root: string) => invoke<Array<string>>('list_files', { root }),
  readFile: (path: string) => invoke<string>('read_file', { path }),
  writeFile: (path: string, contents: string) => invoke<void>('write_file', { path, contents }),
  watchDir: (path: string) => invoke<void>('watch_dir', { path }),
  fsCreateFile: (path: string) => invoke<void>('fs_create_file', { path }),
  fsCreateDir: (path: string) => invoke<void>('fs_create_dir', { path }),
  gitStatus: (root: string) => invoke<GitStatus>('git_status', { root }),
  gitDiffSummary: (root: string) => invoke<GitDiffSummary>('git_diff_summary', { root }),
  gitBranches: (root: string) => invoke<GitBranches>('git_branches', { root }),
  gitCheckout: (root: string, branch: string) => invoke<void>('git_checkout', { root, branch }),
  gitCreateBranch: (root: string, name: string, checkout: boolean) =>
    invoke<void>('git_create_branch', { root, name, checkout }),
  gitStage: (root: string, paths: Array<string>) => invoke<void>('git_stage', { root, paths }),
  gitUnstage: (root: string, paths: Array<string>) => invoke<void>('git_unstage', { root, paths }),
  // Restores tracked files from the index and deletes untracked ones.
  gitDiscard: (root: string, paths: Array<string>) => invoke<void>('git_discard', { root, paths }),
  gitFileVersions: (root: string, path: string) => invoke<GitFileVersions>('git_file_versions', { root, path }),
  // `amend` with an empty message keeps the last commit's message.
  gitCommit: (root: string, message: string, stageAll: boolean, amend: boolean) =>
    invoke<GitCommitResult>('git_commit', { root, message, stageAll, amend }),
  gitInit: (root: string) => invoke<void>('git_init', { root }),
  gitPush: (root: string) => invoke<GitPushResult>('git_push', { root }),
  // Describes the staged changes, or every change when nothing is staged; `model` null is the provider's cheapest.
  gitGenerateCommitMessage: (root: string, account: AccountRef, model: string | null, styleHint: string | null) =>
    invoke<string>('git_generate_commit_message', { root, account, model, styleHint }),
  ghStatus: () => invoke<GhStatus>('gh_status'),
  ghPrCreate: (root: string) => invoke<string>('gh_pr_create', { root }),
  // `owner/repo` of the project's GitHub remote (origin first), or null.
  issuesRepo: (root: string) => invoke<string | null>('issues_repo', { root }),
  issuesList: (root: string, query: IssueQuery) => invoke<IssuePage>('issues_list', { root, query }),
  issuesView: (root: string, number: number) => invoke<IssueDetail>('issues_view', { root, number }),
  issuesLabels: (root: string) => invoke<Array<IssueLabel>>('issues_labels', { root }),
  projectIcon: (root: string) => invoke<string | null>('project_icon', { root }),
  imageDataUrl: (path: string) => invoke<string>('image_data_url', { path }),
  saveProjectIcon: (projectId: string, dataUrl: string) =>
    invoke<string>('save_project_icon', { projectId, dataUrl }),
  readProjectIcon: (projectId: string) => invoke<string | null>('read_project_icon', { projectId }),
  removeProjectIcon: (projectId: string) => invoke<void>('remove_project_icon', { projectId }),
  scratchDir: (sessionId: string) => invoke<string>('scratch_dir', { sessionId }),
  scratchRemove: (sessionId: string) => invoke<void>('scratch_remove', { sessionId }),
  loadState: () => invoke<unknown>('load_state'),
  saveState: (state: unknown) => invoke<void>('save_state', { state }),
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
  sessionSend: (sessionId: string, messageId: string, text: string, images: Array<ImageInput>) =>
    invoke<void>('session_send', { sessionId, messageId, text, images }),
  sessionInterrupt: (sessionId: string) => invoke<void>('session_interrupt', { sessionId }),
  sessionSetOptions: (sessionId: string, options: SessionOptions) =>
    invoke<void>('session_set_options', { sessionId, options }),
  agentAnswerApproval: (sessionId: string, requestId: string, decision: ApprovalDecision) =>
    invoke<void>('agent_answer_approval', { sessionId, requestId, decision }),
  agentInspectPaths: (paths: Array<string>) => invoke<Array<AttachedPath>>('agent_inspect_paths', { paths }),
  sessionRewind: (sessionId: string, beforeMessageId: string) =>
    invoke<SessionInfo>('session_rewind', { sessionId, beforeMessageId }),
  sessionFork: (sessionId: string, newSessionId: string, upToMessageId: string | null) =>
    invoke<SessionInfo>('session_fork', { sessionId, newSessionId, upToMessageId }),
  sessionSideQuestion: (sessionId: string, question: string) =>
    invoke<string>('session_side_question', { sessionId, question }),
  // Fails while a turn runs. `sessionOpen` with another account moves the session the same way.
  sessionMoveAccount: (sessionId: string, account: AccountRef) =>
    invoke<SessionInfo>('session_move_account', { sessionId, account }),
  sessionClose: (sessionId: string) => invoke<void>('session_close', { sessionId }),
  providerCatalog: (account: AccountRef) => invoke<Catalog>('provider_catalog', { account }),
  accountsDetect: () => invoke<Array<Account>>('accounts_detect'),
  accountInspect: (provider: AgentKind, configDir: string) =>
    invoke<Account>('account_inspect', { provider, configDir }),
  usageRead: (account: AccountRef) => invoke<UsageRead>('usage_read', { account }),
  // `turnId` is the app's message id of the prompt about to run; null when `root` is not a git repository.
  checkpointCreate: (root: string, sessionId: string, turnId: string) =>
    invoke<string | null>('checkpoint_create', { root, sessionId, turnId }),
  checkpointRestore: (root: string, sessionId: string, turnId: string) =>
    invoke<void>('checkpoint_restore', { root, sessionId, turnId }),
  checkpointsPrune: (root: string, sessionId: string) => invoke<void>('checkpoints_prune', { root, sessionId }),
  voiceModelStatus: () => invoke<VoiceModelStatus>('voice_model_status'),
  voiceModelDownload: (onProgress: (progress: VoiceDownloadProgress) => void) => {
    const channel = new Channel<VoiceDownloadProgress>()
    channel.onmessage = onProgress
    return invoke<VoiceModelStatus>('voice_model_download', { onProgress: channel })
  },
  // `pcm` is base64 of 16-bit little-endian mono samples; `language` a BCP 47 tag, or null for auto-detect.
  voiceTranscribe: (pcm: string, sampleRate: number, language: string | null) =>
    invoke<string>('voice_transcribe', { pcm, sampleRate, language }),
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
  searchStart: (id: number, root: string, query: SearchQuery, onResult: (file: SearchFile) => void) => {
    const channel = new Channel<SearchFile>()
    channel.onmessage = onResult
    return invoke<SearchSummary>('search_start', { id, root, query, onResult: channel })
  },
  searchCancel: (id: number) => invoke<void>('search_cancel', { id }),
  formatResolve: (root: string, path: string) => invoke<FormatterResolution>('format_resolve', { root, path }),
  formatText: (root: string, path: string, text: string) => invoke<string>('format_text', { root, path, text }),
  prettierConfig: (root: string, path: string) =>
    invoke<Record<string, unknown>>('prettier_config', { root, path }),
  formattersMissing: (root: string) => invoke<Array<MissingFormatter>>('formatters_missing', { root }),
  formatterInstall: (tool: FormatterTool, onProgress: (progress: FormatterInstallProgress) => void) => {
    const channel = new Channel<FormatterInstallProgress>()
    channel.onmessage = onProgress
    return invoke<void>('formatter_install', { tool, onProgress: channel })
  },
  onFsChanged: (handler: (paths: Array<string>) => void) =>
    listen<Array<string>>('fs-changed', (event) => handler(event.payload))
}
