import { create } from 'zustand'

import { SETTINGS_SECTIONS } from './constants'
import type { Settings, SettingsSection } from './types'

export const DEFAULT_SETTINGS: Settings = {
  notifySystem: true,
  notifyToast: true,
  theme: 'theme',
  editorFontSize: 13,
  editorWordWrap: false,
  formatOnSave: true,
  defaultAgent: 'claude',
  access: 'autoEdits',
  claudeModel: '',
  codexModel: '',
  voiceLanguage: 'system',
  commitEditFirst: false,
  commitStyleHint: '',
  commitAgent: 'default',
  commitModel: '',
  commitAskDefaultBranch: true,
  terminalFontSize: 13,
  terminalShell: '',
  terminalSuggestions: true
}

type SettingsStore = Settings & {
  update: (patch: Partial<Settings>) => void
}

export const useSettings = create<SettingsStore>()((set) => ({
  ...DEFAULT_SETTINGS,
  update: (patch) => set(patch)
}))

// Subscribed here, before any importer can subscribe, so listeners that read CSS variables see the new theme.
useSettings.subscribe((state, previous) => {
  if (state.theme !== previous.theme) document.documentElement.dataset.theme = state.theme
})

type SettingsDialogStore = {
  isOpen: boolean
  section: SettingsSection
  open: (section?: SettingsSection) => void
  close: () => void
}

export const useSettingsDialog = create<SettingsDialogStore>()((set) => ({
  isOpen: false,
  section: SETTINGS_SECTIONS[0].id,
  open: (section) => set((state) => ({ isOpen: true, section: section ?? state.section })),
  close: () => set({ isOpen: false })
}))
