import { msg } from '@lingui/core/macro'
import type { Label } from '@/lib/i18n'
import type { SkillAgent } from '@/lib/ipc'

export const SKILL_TABS = [
  { id: 'all', label: msg`All` },
  { id: 'home', label: msg`Home` },
  { id: 'plugin', label: msg`Plugin` }
] as const

export const AGENT_LABELS: Record<SkillAgent, Label> = {
  claude: 'Claude',
  codex: 'Codex',
  shared: msg`Shared (.agents)`,
  cursor: 'Cursor',
  opencode: 'OpenCode',
  gemini: 'Gemini'
}

// Gemini reads its own folder too, but is offered as a filter only when one of its skills is found.
export const FILTER_AGENTS: ReadonlyArray<SkillAgent> = ['claude', 'codex', 'shared', 'cursor', 'opencode']

// The review starts with every skill checked only when a link holds this many or fewer.
export const AUTO_CHECK_LIMIT = 5

// Radix Select values can't be empty, so Home (no project) has its own value.
export const HOME_TARGET = '__home__'
