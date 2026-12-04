import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

export type DirEntry = { name: string; path: string; isDir: boolean; isIgnored: boolean }

export type GitFile = { path: string; code: string }
export type GitStatus = { isRepo: boolean; branch: string | null; files: Array<GitFile> }

export type AgentKind = 'claude' | 'codex'
export type Access = 'readOnly' | 'edit' | 'full'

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
}

export type SessionInfo = { providerSessionId: string | null; running: boolean }

export type ImageInput = { mediaType: string; dataBase64: string }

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
  | { type: 'exited' }

export type OpenSessionRequest = {
  sessionId: string
  account: AccountRef
  cwd: string
  resumeId: string | null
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

export const ipc = {
  listDir: (path: string) => invoke<Array<DirEntry>>('list_dir', { path }),
  listFiles: (root: string) => invoke<Array<string>>('list_files', { root }),
  readFile: (path: string) => invoke<string>('read_file', { path }),
  writeFile: (path: string, contents: string) => invoke<void>('write_file', { path, contents }),
  watchDir: (path: string) => invoke<void>('watch_dir', { path }),
  gitStatus: (root: string) => invoke<GitStatus>('git_status', { root }),
  projectIcon: (root: string) => invoke<string | null>('project_icon', { root }),
  imageDataUrl: (path: string) => invoke<string>('image_data_url', { path }),
  scratchDir: (sessionId: string) => invoke<string>('scratch_dir', { sessionId }),
  loadState: () => invoke<unknown>('load_state'),
  saveState: (state: unknown) => invoke<void>('save_state', { state }),
  agentCancel: (runId: string) => invoke<void>('agent_cancel', { runId }),
  agentRun: (request: RunRequest, onEvent: (event: AgentEvent) => void) => {
    const channel = new Channel<AgentEvent>()
    channel.onmessage = onEvent
    return invoke<void>('agent_run', { request, onEvent: channel })
  },
  sessionOpen: (request: OpenSessionRequest, onEvent: (event: SessionEvent) => void) => {
    const channel = new Channel<SessionEvent>()
    channel.onmessage = onEvent
    return invoke<SessionInfo>('session_open', { ...request, onEvent: channel })
  },
  sessionSend: (sessionId: string, messageId: string, text: string, images: Array<ImageInput>) =>
    invoke<void>('session_send', { sessionId, messageId, text, images }),
  sessionInterrupt: (sessionId: string) => invoke<void>('session_interrupt', { sessionId }),
  sessionSetOptions: (sessionId: string, options: SessionOptions) =>
    invoke<void>('session_set_options', { sessionId, options }),
  sessionRewind: (sessionId: string, beforeMessageId: string) =>
    invoke<void>('session_rewind', { sessionId, beforeMessageId }),
  sessionFork: (sessionId: string, newSessionId: string, upToMessageId: string | null) =>
    invoke<string>('session_fork', { sessionId, newSessionId, upToMessageId }),
  sessionSideQuestion: (sessionId: string, question: string) =>
    invoke<string>('session_side_question', { sessionId, question }),
  // The way to switch a session's account (same provider): copies the CLI's conversation record to the new account
  // and resumes it there. Fails while a turn runs. `sessionOpen` with another account does the same move.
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
  onFsChanged: (handler: (paths: Array<string>) => void) =>
    listen<Array<string>>('fs-changed', (event) => handler(event.payload))
}
