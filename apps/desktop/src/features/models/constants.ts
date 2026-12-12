import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { AgentKind } from '@/lib/ipc'

export const PROVIDERS = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'muse', label: 'Muse Code' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'qwen', label: 'Qwen Code' },
  { id: 'minimax', label: 'MiniMax Code' },
  { id: 'grok', label: 'Grok' },
  { id: 'kiro', label: 'Kiro' },
  { id: 'kimi', label: 'Kimi' },
  { id: 'cline', label: 'Cline' },
  { id: 'pi', label: 'Pi' },
  { id: 'ollama', label: 'Ollama' },
  { id: 'custom', label: 'Custom agent' }
] as const satisfies ReadonlyArray<{ id: AgentKind; label: string }>

export const PROVIDER_ACCENTS: Record<AgentKind, string> = {
  claude: '#d97757',
  codex: '#7a9cf5',
  opencode: '#9ca3af',
  gemini: '#4f8df7',
  muse: '#a78bfa',
  cursor: '#a3a3a3',
  qwen: '#615ced',
  minimax: '#f2545b',
  grok: '#d4d4d4',
  kiro: '#9046ff',
  kimi: '#3b82f6',
  cline: '#8b949e',
  pi: '#10b981',
  ollama: '#d4d4d4',
  custom: '#9ca3af'
}

export const EFFORT_LABELS: Record<string, MessageDescriptor> = {
  none: msg`None`,
  minimal: msg`Minimal`,
  low: msg`Low`,
  medium: msg`Medium`,
  high: msg`High`,
  xhigh: msg`Extra High`,
  max: msg`Max`
}

export const WINDOW_LENGTHS_MS = {
  fiveHour: 5 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000
} as const

export const USAGE_REFRESH_MS = 60_000

export const MODEL_SHORTCUT_COUNT = 9

// Offered for an instance's colour; null keeps the kind's own accent.
export const INSTANCE_COLORS = ['#d97757', '#e5b454', '#6fbf73', '#4fb6c2', '#7a9cf5', '#a78bfa', '#e07aa8'] as const

export const SIGN_IN_POLL_MS = 3_000

// The terminal sign-in keeps being checked in the background this long after the wizard closes.
export const SIGN_IN_WATCH_MS = 10 * 60_000

// Folder names under the home folder suggested for a second instance; Gemini's variable names a home folder.
export const SECOND_FOLDER_STEM: Record<AgentKind, string> = {
  claude: '~/.claude',
  codex: '~/.codex',
  opencode: '~/.opencode',
  gemini: '~/.gemini-home',
  muse: '~/.muse',
  cursor: '~/.cursor',
  qwen: '~/.qwen',
  minimax: '~/.mcode',
  grok: '~/.grok',
  kiro: '~/.kiro',
  kimi: '~/.kimi',
  cline: '~/.cline',
  pi: '~/.pi',
  ollama: '~/.claude',
  custom: '~'
}

// Picked for a custom agent; an uploaded image is the other choice.
export const CUSTOM_AGENT_ICONS = ['bot', 'sparkles', 'terminal', 'cpu', 'brain', 'zap', 'rocket', 'code'] as const

export const CUSTOM_ICON_PX = 64

// Agents users asked for that have no stable ACP or headless mode yet.
export const COMING_SOON_AGENTS = [{ id: 'deepseek', label: 'DeepSeek Harness', program: 'dsh' }] as const

export const CLI_UPDATE_TICK_MS = 60 * 60_000
export const CLI_UPDATE_START_MAX_AGE_S = 60 * 60
// A little under a day, so the hourly tick fetches about once a day rather than every 25 hours.
export const CLI_UPDATE_DAILY_MAX_AGE_S = 23 * 60 * 60
