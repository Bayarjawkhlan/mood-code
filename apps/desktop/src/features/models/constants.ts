import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

import type { AgentKind } from '@/lib/ipc'

export const PROVIDERS = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'muse', label: 'Muse Code' }
] as const satisfies ReadonlyArray<{ id: AgentKind; label: string }>

export const PROVIDER_ACCENTS: Record<AgentKind, string> = {
  claude: '#d97757',
  codex: '#7a9cf5',
  opencode: '#9ca3af',
  gemini: '#4f8df7',
  muse: '#a78bfa'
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
  muse: '~/.muse'
}
