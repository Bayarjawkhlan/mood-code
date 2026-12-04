import { BotIcon, CodeXmlIcon } from 'lucide-react'

import type { SettingsSectionDef } from './types'

export const ACCESS_OPTIONS = [
  { id: 'readOnly', label: 'Read only', description: 'The agent can read and plan but not change files.' },
  { id: 'edit', label: 'Edit files', description: 'The agent can edit files in the project.' },
  { id: 'full', label: 'Full access', description: 'No sandbox and no approvals. Use with care.' }
] as const

export const AGENT_OPTIONS = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' }
] as const

export const EDITOR_FONT_SIZES = [11, 12, 13, 14, 15, 16, 17, 18] as const

export const SETTINGS_SECTIONS = [
  {
    id: 'editor',
    label: 'Editor',
    group: null,
    icon: CodeXmlIcon,
    rows: [
      { field: 'editorFontSize', title: 'Font size', description: 'Text size in the code editor, in pixels.' },
      {
        field: 'editorWordWrap',
        title: 'Word wrap',
        description: 'Wrap long lines at the panel edge instead of scrolling sideways.'
      }
    ]
  },
  {
    id: 'agents',
    label: 'Agents',
    group: null,
    icon: BotIcon,
    rows: [
      { field: 'defaultAgent', title: 'Default agent', description: 'The agent a new session starts with.' },
      {
        field: 'access',
        title: 'Access level',
        description: 'What agents may do in your project. The composer changes the same setting.'
      },
      {
        field: 'claudeModel',
        title: 'Claude model',
        description: 'Passed to the Claude CLI as --model. Leave empty to use the CLI default.'
      },
      {
        field: 'codexModel',
        title: 'Codex model',
        description: 'Passed to the Codex CLI as --model. Leave empty to use the CLI default.'
      }
    ]
  }
] as const satisfies readonly SettingsSectionDef[]
