import { create } from 'zustand'

import type { Access, AgentKind } from '@/lib/ipc'

import type { Mode, ThemeId } from './constants'

export type Settings = {
  theme: ThemeId
  mode: Mode
  editorFontSize: number
  editorWordWrap: boolean
  defaultAgent: AgentKind
  access: Access
  claudeModel: string
  codexModel: string
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'neutral',
  mode: 'system',
  editorFontSize: 13,
  editorWordWrap: false,
  defaultAgent: 'claude',
  access: 'edit',
  claudeModel: '',
  codexModel: ''
}

type SettingsStore = Settings & {
  update: (patch: Partial<Settings>) => void
}

export const useSettings = create<SettingsStore>()((set) => ({
  ...DEFAULT_SETTINGS,
  update: (patch) => set(patch)
}))
