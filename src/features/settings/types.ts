import type { LucideIcon } from 'lucide-react'

import type { Access, AgentKind } from '@/lib/ipc'

import type { COMMIT_AGENT_OPTIONS, SETTINGS_SECTIONS, THEMES } from './constants'

export type ThemeId = (typeof THEMES)[number]['id']

export type CommitAgent = (typeof COMMIT_AGENT_OPTIONS)[number]['id']

export type Settings = {
  notifySystem: boolean
  notifyToast: boolean
  theme: ThemeId
  editorFontSize: number
  editorWordWrap: boolean
  formatOnSave: boolean
  defaultAgent: AgentKind
  access: Access
  claudeModel: string
  codexModel: string
  // 'system' follows the Mac's language, 'auto' lets Whisper detect it, anything else is an ISO 639-1 code.
  voiceLanguage: string
  commitEditFirst: boolean
  commitStyleHint: string
  // 'default' follows `defaultAgent`.
  commitAgent: CommitAgent
  // Empty means the provider's cheapest model.
  commitModel: string
  commitAskDefaultBranch: boolean
  terminalFontSize: number
  // Empty means the user's login shell.
  terminalShell: string
  terminalSuggestions: boolean
}

export type SettingsField = keyof Settings

export type SettingsRowDef = {
  field: SettingsField
  title: string
  description: string
}

export type SettingsSectionDef = {
  id: string
  label: string
  group: string | null
  icon: LucideIcon
  rows: readonly SettingsRowDef[]
  component?: SettingsSectionComponent
  keywords?: string
}

export type SettingsSectionComponent = 'accounts' | 'voice' | 'keybindings' | 'terminal'

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id']
