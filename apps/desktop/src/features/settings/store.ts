import { create } from 'zustand'
import { showPage } from '@/features/shell/utils'
import { DEFAULT_SIDEBAR_ITEMS } from '@/features/sidebar/nav'
import { DEFAULT_CARD_LINES, DEFAULT_ROW_LAYOUT } from '@/features/sidebar/row-layout'
import { applyContrast } from '@/features/themes/contrast'
import { customThemes, themeScheme, writeUserThemes } from '@/features/themes/utils'
import { DEFAULT_SNOOZE_PRESETS } from '@/features/workspace/constants'
import { activateLanguage } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import { isIdeWindow } from '@/lib/window'
import {
  CHAT_WIDTH_OPTIONS,
  DEFAULT_CODE_FONT,
  DEFAULT_INTERFACE_FONT,
  NEW_THREAD_PROJECT,
  SETTINGS_SECTIONS
} from './constants'
import { DEFAULT_THREAD_TREE } from './options'
import type { Settings, SettingsSection } from './types'

export const DEFAULT_SETTINGS: Settings = {
  notifyFinished: true,
  notifyNeedsInput: true,
  notifyFailed: true,
  notifyUsageLimit: true,
  notifyTerminalBell: false,
  notifyOnlyInBackground: true,
  notifySkipShownThread: false,
  notifySound: 'off',
  notifySoundVolume: 70,
  notifyToast: true,
  dockBadge: true,
  confirmDeleteThread: true,
  confirmCloseTerminal: true,
  confirmTrash: true,
  quitMode: 'hold',
  keepAwake: false,
  sidebarItems: [...DEFAULT_SIDEBAR_ITEMS],
  musicShown: true,
  musicPlace: 'settled',
  rowLayout: DEFAULT_ROW_LAYOUT,
  rowSpacing: 'normal',
  hoverCard: true,
  hoverCardLines: DEFAULT_CARD_LINES,
  threadTimes: 'relative',
  ...DEFAULT_THREAD_TREE,
  projectOrder: 'added',
  threadOrder: 'activity',
  timeFormat: 'system',
  language: 'system',
  theme: 'theme',
  themeFollowsSystem: false,
  themeOther: '',
  userThemes: [],
  pluginThemes: [],
  hiddenTabs: [],
  interfaceFontFamily: DEFAULT_INTERFACE_FONT,
  interfaceFontSize: 13,
  chatWidth: 'comfortable',
  sendWith: 'enter',
  enterWhileWorking: 'queue',
  openThreadAt: 'end',
  toolCalls: 'all',
  htmlPages: 'page',
  cacheCountdown: true,
  ideSidebarSide: 'left',
  codeFontFamily: DEFAULT_CODE_FONT,
  terminalFontFamily: '',
  contrast: 'system',
  motion: 'system',
  chatCodeWrap: false,
  editorFontSize: 13,
  editorWordWrap: false,
  editorBreadcrumbs: true,
  editorStickyScroll: true,
  editorPreviewTabs: true,
  formatOnSave: true,
  editorIndent: 'space-2',
  trimTrailingSpaces: false,
  finalNewline: false,
  autoSave: 'off',
  askBeforeClosing: false,
  languageFeatures: true,
  editorChangeMarks: true,
  editorBlame: true,
  editorIndentGuides: true,
  editorBracketColors: false,
  editorWhitespace: 'off',
  editorRulers: '',
  editorLinkedTags: true,
  editorEmmet: true,
  codeSuggestions: true,
  codeSuggestionsAutomatic: true,
  codeSuggestionProvider: null,
  codeSuggestionSetups: {},
  snippets: [],
  organizeImportsOnSave: false,
  updateImportsOnMove: 'ask',
  editorInlayHints: false,
  editorSemanticColors: true,
  iconTheme: 'material',
  customFormatters: [],
  disabledFormatters: [],
  useProjectFormatter: true,
  diffLayout: 'split',
  diffFilesStart: 'open',
  diffHideWhitespace: false,
  diffWordWrap: false,
  diffLineNumbers: true,
  diffContext: '3',
  diffColors: 'redGreen',
  defaultAgent: 'claude',
  access: 'autoEdits',
  defaultInstance: '',
  defaultModel: '',
  defaultEffort: '',
  fallbackChain: [],
  newThreadProject: NEW_THREAD_PROJECT.active,
  suggestPrompts: true,
  threadTitles: true,
  titleAgent: 'default',
  titleInstance: '',
  titleModel: '',
  jobReviewer: '',
  jobReviewerModel: '',
  snoozePresets: [...DEFAULT_SNOOZE_PRESETS],
  resumeAfterLimit: false,
  snoozeUntilLimitReset: false,
  autoSettle: false,
  autoSettleDays: 7,
  autoSettleKeepUnread: false,
  autoSettleKeepOpenPr: true,
  settleMerged: false,
  settleScheduleRuns: true,
  subThreadsMax: 6,
  subThreadDepth: 4,
  subThreadsOtherProviders: false,
  subThreadsAutoClose: true,
  coordinatorsApprove: false,
  voiceLanguage: 'en',
  voiceModel: 'whisper-base',
  // Empty is the system default input.
  voiceMicrophone: '',
  voiceRemoveFillers: true,
  voiceDictionary: [],
  voiceSilenceStop: '60',
  voiceUseGpu: true,
  voiceKeepLoaded: '15',
  voiceAnywhere: false,
  voiceAnywhereKey: 'default',
  commitEditFirst: false,
  commitStyleHint: '',
  commitAgent: 'default',
  commitInstance: '',
  commitModel: '',
  commitAskDefaultBranch: true,
  prDraft: false,
  prUseTemplate: true,
  prFillWithAgent: false,
  prOpenInBrowser: false,
  mergeWith: 'last',
  lastMergeMethod: '',
  agentCredits: 'keep',
  keepMainUpToDate: false,
  worktreeLocation: '',
  worktreeFromRemote: true,
  worktreeBranchPrefix: 'mood/',
  worktreeDeleteWithThread: true,
  worktreeDeleteMerged: true,
  worktreeDeleteInactive: false,
  worktreeInactiveDays: 30,
  scmProviders: ['github'],
  terminalFontSize: 13,
  terminalShell: '',
  terminalSuggestions: true,
  terminalCopyOnSelect: false,
  terminalRightClickPaste: false,
  terminalScrollOnInput: true,
  terminalOsc52: true,
  terminalOptionAsAlt: 'off',
  terminalScrollSpeed: '1',
  terminalFastScrollSpeed: '5',
  terminalScrollback: '10000',
  terminalGpu: 'auto',
  terminalCursor: 'block',
  terminalCursorBlink: true,
  terminalLineHeight: '1.2',
  terminalBoldBright: true,
  usageDisplay: 'left',
  usageModelWindows: false,
  pomodoroStart: 'manual',
  pomodoroFocusMinutes: 25,
  pomodoroBreakMinutes: 5,
  pomodoroLongBreak: true,
  pomodoroLongBreakMinutes: 15,
  pomodoroLongBreakEvery: 4,
  pomodoroHoldSeconds: '5',
  pomodoroSound: true,
  pomodoroPausesMusic: false,
  simulatorsInTopBar: true,
  simulatorColdBoot: false,
  agentsUseSimulators: true,
  autoCheckUpdates: true,
  skippedUpdateVersion: '',
  projectChecks: {},
  fileViews: {}
}

type SettingsStore = Settings & {
  update: (patch: Partial<Settings>) => void
}

// 14 stays 100% so a saved size renders as it always did; 13 is only the fresh-install default.
export const applyInterfaceFontSize = (size: number) => {
  document.documentElement.style.fontSize = `${(size / 14) * 100}%`
}

export const isDarkTheme = (theme: string) => themeScheme(theme, customThemes(useSettings.getState())) !== 'light'

export const useSettings = create<SettingsStore>()((set) => ({
  ...DEFAULT_SETTINGS,
  update: (patch) => set(patch)
}))

// Subscribed here, before any importer can subscribe, so listeners that read CSS variables see the new values.
useSettings.subscribe((state, previous) => {
  const root = document.documentElement
  if (state.language !== previous.language) activateLanguage(state.language)
  const hasNewThemes = state.userThemes !== previous.userThemes || state.pluginThemes !== previous.pluginThemes
  if (hasNewThemes) writeUserThemes(customThemes(state))
  if (state.theme !== previous.theme || hasNewThemes) {
    root.dataset.theme = state.theme
    root.classList.toggle('dark', isDarkTheme(state.theme))
  }
  if (state.theme !== previous.theme || hasNewThemes || state.contrast !== previous.contrast) {
    applyContrast(state.contrast)
  }
  if (state.motion !== previous.motion) {
    if (state.motion === 'reduced') root.dataset.motion = 'reduced'
    else delete root.dataset.motion
  }
  if (state.chatCodeWrap !== previous.chatCodeWrap) {
    root.style.setProperty('--chat-code-white-space', state.chatCodeWrap ? 'pre-wrap' : null)
  }
  if (state.terminalFontFamily !== previous.terminalFontFamily) {
    root.style.setProperty('--terminal-font-family', state.terminalFontFamily.trim() || null)
  }
  if (state.interfaceFontFamily !== previous.interfaceFontFamily) {
    const family = state.interfaceFontFamily.trim()
    if (family && family !== DEFAULT_INTERFACE_FONT) root.style.setProperty('--ui-font-family', family)
    else root.style.removeProperty('--ui-font-family')
  }
  if (state.interfaceFontSize !== previous.interfaceFontSize) applyInterfaceFontSize(state.interfaceFontSize)
  if (state.chatWidth !== previous.chatWidth) {
    const width = CHAT_WIDTH_OPTIONS.find((option) => option.id === state.chatWidth)?.width
    root.style.setProperty('--chat-width', width ?? null)
  }
  if (state.diffColors !== previous.diffColors) {
    if (state.diffColors === 'redGreen') delete root.dataset.diffColors
    else root.dataset.diffColors = state.diffColors
  }
  if (state.codeFontFamily !== previous.codeFontFamily) {
    const family = state.codeFontFamily.trim()
    if (family && family !== DEFAULT_CODE_FONT) root.style.setProperty('--code-font-family', family)
    else root.style.removeProperty('--code-font-family')
  }
})

type SettingsPageStore = {
  section: SettingsSection
  // The Projects section shows this project's page; null shows the list.
  projectId: string | null
  searchRequest: number
  open: (section?: SettingsSection) => void
  openProject: (projectId: string | null) => void
  focusSearch: () => void
}

// Settings live in the main window, which owns the saved state; an IDE window hands every open request to it.
const showSettings = (section: SettingsSection) => {
  if (!isIdeWindow) {
    showPage('settings')
    return
  }
  ipc
    .windowShowSettings(section)
    .catch((error: unknown) => console.error('Could not open settings in the main window', error))
}

export const useSettingsPage = create<SettingsPageStore>()((set, get) => ({
  section: SETTINGS_SECTIONS[0].id,
  projectId: null,
  searchRequest: 0,
  open: (section) => {
    set((state) => ({
      section: section ?? state.section,
      projectId: section === undefined ? state.projectId : null
    }))
    showSettings(get().section)
  },
  openProject: (projectId) => {
    set({ section: 'projects', projectId })
    showSettings('projects')
  },
  focusSearch: () => {
    get().open()
    set((state) => ({ searchRequest: state.searchRequest + 1 }))
  }
}))
