import type { LucideIcon } from 'lucide-react'

import type { UserTheme } from '@/features/themes/types'
import type { Access, AgentKind, CustomFormatter, FormatterTool, ScmProvider } from '@/lib/ipc'

import type {
  CHAT_WIDTH_OPTIONS,
  COMMIT_AGENT_OPTIONS,
  DIFF_LAYOUT_OPTIONS,
  NOTIFICATION_OPTIONS,
  QUIT_OPTIONS,
  SEND_WITH_OPTIONS,
  SETTINGS_SECTIONS,
  THEMES,
  TIME_FORMAT_OPTIONS,
  TOOL_CALL_OPTIONS
} from './constants'

export type ThemeId = (typeof THEMES)[number]['id']

export type NotificationMode = (typeof NOTIFICATION_OPTIONS)[number]['id']

export type QuitMode = (typeof QUIT_OPTIONS)[number]['id']

export type TimeFormat = (typeof TIME_FORMAT_OPTIONS)[number]['id']

export type ChatWidth = (typeof CHAT_WIDTH_OPTIONS)[number]['id']

export type SendWith = (typeof SEND_WITH_OPTIONS)[number]['id']

export type ToolCallsMode = (typeof TOOL_CALL_OPTIONS)[number]['id']

export type DiffLayout = (typeof DIFF_LAYOUT_OPTIONS)[number]['id']

export type CommitAgent = (typeof COMMIT_AGENT_OPTIONS)[number]['id']

export type Settings = {
  notifications: NotificationMode
  notifyToast: boolean
  confirmDeleteSession: boolean
  confirmCloseTerminal: boolean
  quitMode: QuitMode
  keepAwake: boolean
  timeFormat: TimeFormat
  // A built-in ThemeId or the id of one of `userThemes`.
  theme: string
  userThemes: Array<UserTheme>
  interfaceFontFamily: string
  interfaceFontSize: number
  chatWidth: ChatWidth
  sendWith: SendWith
  toolCalls: ToolCallsMode
  codeFontFamily: string
  editorFontSize: number
  editorWordWrap: boolean
  formatOnSave: boolean
  // Order is priority: the first enabled one matching a file wins over the built-in formatter.
  customFormatters: Array<CustomFormatter>
  disabledFormatters: Array<FormatterTool>
  useProjectFormatter: boolean
  diffLayout: DiffLayout
  diffHideWhitespace: boolean
  defaultAgent: AgentKind
  access: Access
  // '' means the default agent's first enabled connection, and the CLI's own default model.
  defaultInstance: string
  defaultModel: string
  autoSettle: boolean
  autoSettleDays: number
  settleScheduleRuns: boolean
  // 'system' follows the Mac's language, 'auto' lets Whisper detect it, anything else is an ISO 639-1 code.
  voiceLanguage: string
  commitEditFirst: boolean
  commitStyleHint: string
  // 'default' follows `defaultAgent`.
  commitAgent: CommitAgent
  // Empty means the commit agent's default instance.
  commitInstance: string
  // Empty means the provider's cheapest model.
  commitModel: string
  commitAskDefaultBranch: boolean
  // Source control providers switched on in Settings → Source control.
  scmProviders: Array<ScmProvider>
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
  stacked?: boolean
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

export type SettingsSectionComponent =
  | 'providers'
  | 'voice'
  | 'keybindings'
  | 'terminal'
  | 'projects'
  | 'archive'
  | 'memory'
  | 'formatters'
  | 'sourceControl'

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id']
