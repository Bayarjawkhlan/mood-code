import type { LucideIcon } from 'lucide-react'

import type { Access, AgentKind } from '@/lib/ipc'

import type { SETTINGS_SECTIONS } from './constants'

export type Settings = {
  notifySystem: boolean
  notifyToast: boolean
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
  terminalFontSize: number
  // Empty means the user's login shell.
  terminalShell: string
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
  // Sections that are more than plain rows; the dialog renders these by kind.
  component?: SettingsSectionComponent
  keywords?: string
}

export type SettingsSectionComponent = 'accounts' | 'voice' | 'keybindings'

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id']
