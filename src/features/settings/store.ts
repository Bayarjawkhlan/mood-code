import { create } from 'zustand'

import { CHAT_WIDTH_OPTIONS, DEFAULT_CODE_FONT, SETTINGS_SECTIONS, THEMES } from './constants'
import type { Settings, SettingsSection, ThemeId } from './types'

export const DEFAULT_SETTINGS: Settings = {
  notifications: 'background',
  notifyToast: true,
  confirmDeleteSession: true,
  confirmCloseTerminal: true,
  quitMode: 'hold',
  keepAwake: true,
  timeFormat: 'relative',
  theme: 'theme',
  interfaceFontSize: 14,
  chatWidth: 'comfortable',
  sendWith: 'enter',
  toolCalls: 'all',
  codeFontFamily: DEFAULT_CODE_FONT,
  editorFontSize: 13,
  editorWordWrap: false,
  formatOnSave: true,
  customFormatters: [],
  disabledFormatters: [],
  useProjectFormatter: true,
  diffLayout: 'split',
  diffHideWhitespace: false,
  defaultAgent: 'claude',
  access: 'autoEdits',
  defaultInstance: '',
  defaultModel: '',
  autoSettle: false,
  autoSettleDays: 7,
  settleScheduleRuns: true,
  voiceLanguage: 'system',
  commitEditFirst: false,
  commitStyleHint: '',
  commitAgent: 'default',
  commitInstance: '',
  commitModel: '',
  commitAskDefaultBranch: true,
  terminalFontSize: 13,
  terminalShell: '',
  terminalSuggestions: true
}

type SettingsStore = Settings & {
  update: (patch: Partial<Settings>) => void
}

export const isDarkTheme = (theme: ThemeId) => THEMES.find((item) => item.id === theme)?.scheme !== 'light'

export const useSettings = create<SettingsStore>()((set) => ({
  ...DEFAULT_SETTINGS,
  update: (patch) => set(patch)
}))

// Subscribed here, before any importer can subscribe, so listeners that read CSS variables see the new values.
useSettings.subscribe((state, previous) => {
  const root = document.documentElement
  if (state.theme !== previous.theme) {
    root.dataset.theme = state.theme
    root.classList.toggle('dark', isDarkTheme(state.theme))
  }
  if (state.interfaceFontSize !== previous.interfaceFontSize) {
    root.style.fontSize = `${(state.interfaceFontSize / 14) * 100}%`
  }
  if (state.chatWidth !== previous.chatWidth) {
    const width = CHAT_WIDTH_OPTIONS.find((option) => option.id === state.chatWidth)?.width
    root.style.setProperty('--chat-width', width ?? null)
  }
  if (state.codeFontFamily !== previous.codeFontFamily) {
    const family = state.codeFontFamily.trim()
    if (family && family !== DEFAULT_CODE_FONT) root.style.setProperty('--code-font-family', family)
    else root.style.removeProperty('--code-font-family')
  }
})

type SettingsDialogStore = {
  isOpen: boolean
  section: SettingsSection
  // The Projects section shows this project's page; null shows the list.
  projectId: string | null
  open: (section?: SettingsSection) => void
  openProject: (projectId: string | null) => void
  close: () => void
}

export const useSettingsDialog = create<SettingsDialogStore>()((set) => ({
  isOpen: false,
  section: SETTINGS_SECTIONS[0].id,
  projectId: null,
  open: (section) =>
    set((state) => ({
      isOpen: true,
      section: section ?? state.section,
      projectId: section === undefined ? state.projectId : null
    })),
  openProject: (projectId) => set({ isOpen: true, section: 'projects', projectId }),
  close: () => set({ isOpen: false })
}))
