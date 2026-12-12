import type { AgentKind, CliSource } from '@/lib/ipc'

// Brand names, never translated. `agent` is the kind an imported thread continues with; null cannot be imported.
export const CLI_SOURCE_INFO = {
  claude: { label: 'Claude Code', agent: 'claude' },
  codex: { label: 'Codex', agent: 'codex' },
  opencode: { label: 'OpenCode', agent: 'opencode' },
  cursor: { label: 'Cursor', agent: 'cursor' },
  gemini: { label: 'Gemini CLI', agent: 'gemini' },
  antigravity: { label: 'Antigravity', agent: null }
} as const satisfies Record<CliSource, { label: string; agent: AgentKind | null }>

export const SEARCH_DEBOUNCE_MS = 150

export const PREVIEW_TURNS = 12

export const CONTEXT_REPLIES = 4

export const CONTEXT_PART_LIMIT = 4000
