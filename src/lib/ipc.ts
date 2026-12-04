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
  onFsChanged: (handler: (paths: Array<string>) => void) =>
    listen<Array<string>>('fs-changed', (event) => handler(event.payload))
}
