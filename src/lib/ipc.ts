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

export type Account = { provider: AgentKind; configDir: string | null }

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

export type UsageWindow = {
  kind: 'fiveHour' | 'weekly' | 'weeklyModel'
  label: string | null
  usedFraction: number
  // Unix milliseconds.
  resetsAt: number | null
}

export type SessionEvent =
  | { type: 'started'; providerSessionId: string }
  | { type: 'textDelta'; text: string; parentToolUseId: string | null }
  | { type: 'text'; text: string; parentToolUseId: string | null }
  | { type: 'tool'; id: string; name: string; detail: string; parentToolUseId: string | null }
  | { type: 'toolResult'; id: string; output: string; isError: boolean }
  | { type: 'subagent'; id: string; name: string; description: string; status: SubagentStatus }
  | { type: 'turnDone'; ok: boolean; stopped: boolean; costUsd: number | null; durationMs: number | null }
  | { type: 'usage'; account: Account; windows: Array<UsageWindow> }
  | { type: 'notice'; message: string }
  | { type: 'error'; message: string }
  | { type: 'exited' }

export type OpenSessionRequest = {
  sessionId: string
  account: Account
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
  sessionClose: (sessionId: string) => invoke<void>('session_close', { sessionId }),
  providerCatalog: (account: Account) => invoke<Catalog>('provider_catalog', { account }),
  onFsChanged: (handler: (paths: Array<string>) => void) =>
    listen<Array<string>>('fs-changed', (event) => handler(event.payload))
}
