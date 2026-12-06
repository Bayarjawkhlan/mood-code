import type { AgentKind } from '@/lib/ipc'

export const PROVIDERS = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' }
] as const satisfies ReadonlyArray<{ id: AgentKind; label: string }>

export const PROVIDER_ACCENTS: Record<AgentKind, string> = {
  claude: '#d97757',
  codex: '#7a9cf5',
  opencode: '#9ca3af',
  gemini: '#4f8df7',
  muse: '#a78bfa'
}

export const EFFORT_LABELS: Record<string, string> = {
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max'
}

export const WINDOW_LENGTHS_MS = {
  fiveHour: 5 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000
} as const

export const USAGE_REFRESH_MS = 60_000

export const MODEL_SHORTCUT_COUNT = 9
