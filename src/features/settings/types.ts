import type { LucideIcon } from 'lucide-react'

import type { Access, AgentKind } from '@/lib/ipc'

import type { SETTINGS_SECTIONS } from './constants'

export type Settings = {
  editorFontSize: number
  editorWordWrap: boolean
  defaultAgent: AgentKind
  access: Access
  claudeModel: string
  codexModel: string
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
}

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id']
