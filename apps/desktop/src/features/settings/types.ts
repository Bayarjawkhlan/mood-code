import type { MessageDescriptor } from '@lingui/core'
import type { FileView, PreviewKind } from '@mood-code/viewers/kinds'
import type { SavedSetups } from '@/features/code-suggestions/types'
import type { NotificationSound } from '@/features/notifications/types'
import type { CardLinePref, RowLayout } from '@/features/sidebar/row-layout'
import type { SidebarItemPref } from '@/features/sidebar/types'
import type { UserSnippet } from '@/features/snippets/types'
import type { UserTheme } from '@/features/themes/types'
import type { SnoozePreset } from '@/features/workspace/types'
import type {
  Access,
  AgentKind,
  CustomFormatter,
  DictationTerm,
  FormatterTool,
  ScmProvider,
  SuggestionProvider,
  TriggerKey
} from '@/lib/ipc'
import type { LucideIcon } from 'lucide-react'
import type {
  AGENT_CREDITS_OPTIONS,
  AUTO_SAVE_OPTIONS,
  CHAT_WIDTH_OPTIONS,
  COMMIT_AGENT_OPTIONS,
  CONTRAST_OPTIONS,
  DIFF_COLOR_OPTIONS,
  DIFF_CONTEXT_OPTIONS,
  DIFF_FILES_OPTIONS,
  DIFF_LAYOUT_OPTIONS,
  EDITOR_INDENT_OPTIONS,
  EDITOR_WHITESPACE_OPTIONS,
  ENTER_WHILE_WORKING_OPTIONS,
  FAST_SCROLL_SPEED_OPTIONS,
  HTML_PAGE_OPTIONS,
  IDE_SIDEBAR_SIDE_OPTIONS,
  KEEP_LOADED_OPTIONS,
  LANGUAGE_OPTIONS,
  MERGE_WITH_OPTIONS,
  MOTION_OPTIONS,
  MUSIC_PLACE_OPTIONS,
  OPEN_THREAD_OPTIONS,
  OPTION_AS_ALT_OPTIONS,
  POMODORO_HOLD_OPTIONS,
  POMODORO_START_OPTIONS,
  PROJECT_ORDER_OPTIONS,
  QUIT_OPTIONS,
  ROW_SPACING_OPTIONS,
  SCROLLBACK_OPTIONS,
  SCROLL_SPEED_OPTIONS,
  SEND_WITH_OPTIONS,
  SETTINGS_SECTIONS,
  SILENCE_STOP_OPTIONS,
  TERMINAL_CURSOR_OPTIONS,
  TERMINAL_GPU_OPTIONS,
  TERMINAL_LINE_HEIGHT_OPTIONS,
  THREAD_GROUPING_OPTIONS,
  THREAD_ORDER_OPTIONS,
  THREAD_TIME_OPTIONS,
  TIME_FORMAT_OPTIONS,
  TITLE_AGENT_OPTIONS,
  TOOL_CALL_OPTIONS,
  UPDATE_IMPORTS_OPTIONS,
  USAGE_DISPLAY_OPTIONS,
  WORKTREE_SETTLED_OPTIONS
} from './constants'

type PomodoroStart = (typeof POMODORO_START_OPTIONS)[number]['id']

type PomodoroHold = (typeof POMODORO_HOLD_OPTIONS)[number]['id']

type QuitMode = (typeof QUIT_OPTIONS)[number]['id']

export type TimeFormat = (typeof TIME_FORMAT_OPTIONS)[number]['id']

export type ThreadGrouping = (typeof THREAD_GROUPING_OPTIONS)[number]['id']

export type ProjectOrder = (typeof PROJECT_ORDER_OPTIONS)[number]['id']

export type ThreadOrder = (typeof THREAD_ORDER_OPTIONS)[number]['id']

type WorktreeWhenSettled = (typeof WORKTREE_SETTLED_OPTIONS)[number]['id']

export type RowSpacing = (typeof ROW_SPACING_OPTIONS)[number]['id']

export type ThreadTimes = (typeof THREAD_TIME_OPTIONS)[number]['id']

type Language = (typeof LANGUAGE_OPTIONS)[number]['id']

type ChatWidth = (typeof CHAT_WIDTH_OPTIONS)[number]['id']

type EnterWhileWorking = (typeof ENTER_WHILE_WORKING_OPTIONS)[number]['id']

export type OpenThreadAt = (typeof OPEN_THREAD_OPTIONS)[number]['id']

type SendWith = (typeof SEND_WITH_OPTIONS)[number]['id']

export type IdeSidebarSide = (typeof IDE_SIDEBAR_SIDE_OPTIONS)[number]['id']

type HtmlPagesMode = (typeof HTML_PAGE_OPTIONS)[number]['id']
export type ToolCallsMode = (typeof TOOL_CALL_OPTIONS)[number]['id']

export type DiffFilesStart = (typeof DIFF_FILES_OPTIONS)[number]['id']

export type MergeWith = (typeof MERGE_WITH_OPTIONS)[number]['id']

type MusicPlace = (typeof MUSIC_PLACE_OPTIONS)[number]['id']

type AgentCredits = (typeof AGENT_CREDITS_OPTIONS)[number]['id']

type DiffLayout = (typeof DIFF_LAYOUT_OPTIONS)[number]['id']

type DiffContext = (typeof DIFF_CONTEXT_OPTIONS)[number]['id']

type DiffColors = (typeof DIFF_COLOR_OPTIONS)[number]['id']

type UsageDisplay = (typeof USAGE_DISPLAY_OPTIONS)[number]['id']

type SilenceStop = (typeof SILENCE_STOP_OPTIONS)[number]['id']

type KeepLoaded = (typeof KEEP_LOADED_OPTIONS)[number]['id']

type OptionAsAlt = (typeof OPTION_AS_ALT_OPTIONS)[number]['id']

type ScrollSpeed = (typeof SCROLL_SPEED_OPTIONS)[number]['id']

type FastScrollSpeed = (typeof FAST_SCROLL_SPEED_OPTIONS)[number]['id']

type Scrollback = (typeof SCROLLBACK_OPTIONS)[number]['id']

export type Contrast = (typeof CONTRAST_OPTIONS)[number]['id']

type Motion = (typeof MOTION_OPTIONS)[number]['id']

type TerminalCursor = (typeof TERMINAL_CURSOR_OPTIONS)[number]['id']

type TerminalLineHeight = (typeof TERMINAL_LINE_HEIGHT_OPTIONS)[number]['id']

type TerminalGpu = (typeof TERMINAL_GPU_OPTIONS)[number]['id']

export type CommitAgent = (typeof COMMIT_AGENT_OPTIONS)[number]['id']

type TitleAgent = (typeof TITLE_AGENT_OPTIONS)[number]['id']

export type Settings = {
  notifyFinished: boolean
  notifyNeedsInput: boolean
  notifyFailed: boolean
  notifyUsageLimit: boolean
  notifyTerminalBell: boolean
  notifyOnlyInBackground: boolean
  notifySkipShownThread: boolean
  notifySound: NotificationSound
  // 0 to 100.
  notifySoundVolume: number
  notifyToast: boolean
  dockBadge: boolean
  confirmDeleteThread: boolean
  confirmCloseTerminal: boolean
  confirmTrash: boolean
  quitMode: QuitMode
  keepAwake: boolean
  // Rail items in order; unpinned ones are listed under More.
  sidebarItems: Array<SidebarItemPref>
  musicShown: boolean
  musicPlace: MusicPlace
  rowLayout: RowLayout
  rowSpacing: RowSpacing
  hoverCard: boolean
  hoverCardLines: ReadonlyArray<CardLinePref>
  threadTimes: ThreadTimes
  threadGrouping: ThreadGrouping
  projectOrder: ProjectOrder
  threadOrder: ThreadOrder
  timeFormat: TimeFormat
  language: Language
  // A built-in ThemeId or the id of one of `userThemes` or `pluginThemes`.
  theme: string
  themeFollowsSystem: boolean
  // The last theme used in the other scheme, for the way back.
  themeOther: string
  userThemes: Array<UserTheme>
  // A copy of the themes the user's plugins add, so the window has its colours before the plugins are read.
  pluginThemes: Array<UserTheme>
  // Right sidebar tabs taken off the strip.
  hiddenTabs: Array<string>
  interfaceFontFamily: string
  interfaceFontSize: number
  chatWidth: ChatWidth
  sendWith: SendWith
  enterWhileWorking: EnterWhileWorking
  openThreadAt: OpenThreadAt
  toolCalls: ToolCallsMode
  htmlPages: HtmlPagesMode
  cacheCountdown: boolean
  ideSidebarSide: IdeSidebarSide
  codeFontFamily: string
  // Empty is the code font.
  terminalFontFamily: string
  contrast: Contrast
  motion: Motion
  chatCodeWrap: boolean
  editorFontSize: number
  editorWordWrap: boolean
  editorBreadcrumbs: boolean
  editorStickyScroll: boolean
  editorPreviewTabs: boolean
  formatOnSave: boolean
  editorIndent: (typeof EDITOR_INDENT_OPTIONS)[number]['id']
  trimTrailingSpaces: boolean
  finalNewline: boolean
  autoSave: (typeof AUTO_SAVE_OPTIONS)[number]['id']
  askBeforeClosing: boolean
  languageFeatures: boolean
  editorChangeMarks: boolean
  editorBlame: boolean
  editorIndentGuides: boolean
  editorBracketColors: boolean
  editorWhitespace: (typeof EDITOR_WHITESPACE_OPTIONS)[number]['id']
  editorRulers: string
  editorLinkedTags: boolean
  editorEmmet: boolean
  codeSuggestions: boolean
  codeSuggestionsAutomatic: boolean
  // Null until one is set up, and nothing is sent before.
  codeSuggestionProvider: SuggestionProvider | null
  codeSuggestionSetups: SavedSetups
  snippets: Array<UserSnippet>
  organizeImportsOnSave: boolean
  updateImportsOnMove: (typeof UPDATE_IMPORTS_OPTIONS)[number]['id']
  editorInlayHints: boolean
  editorSemanticColors: boolean
  // `material` (built in) or an installed icon theme plugin's id.
  iconTheme: string
  // Order is priority: the first enabled one matching a file wins over the built-in formatter.
  customFormatters: Array<CustomFormatter>
  disabledFormatters: Array<FormatterTool>
  useProjectFormatter: boolean
  diffLayout: DiffLayout
  diffFilesStart: DiffFilesStart
  diffHideWhitespace: boolean
  diffWordWrap: boolean
  diffLineNumbers: boolean
  diffContext: DiffContext
  diffColors: DiffColors
  defaultAgent: AgentKind
  access: Access
  // '' means the default agent's first enabled connection, and the CLI's own default model.
  defaultInstance: string
  defaultModel: string
  // '' is the CLI's default effort.
  defaultEffort: string
  fallbackChain: Array<FallbackEntry>
  // A NEW_THREAD_PROJECT value or a project id.
  newThreadProject: string
  suggestPrompts: boolean
  threadTitles: boolean
  // 'default' is the thread's own account.
  titleAgent: TitleAgent
  // Empty means the title agent's default instance.
  titleInstance: string
  // Empty means the provider's cheapest model.
  titleModel: string
  // A connection. Empty means the account that built the job, with the model that built it.
  jobReviewer: string
  // Empty means the model a new thread with that connection starts with.
  jobReviewerModel: string
  snoozePresets: Array<SnoozePreset>
  resumeAfterLimit: boolean
  snoozeUntilLimitReset: boolean
  autoSettle: boolean
  autoSettleDays: number
  autoSettleKeepUnread: boolean
  autoSettleKeepOpenPr: boolean
  settleMerged: boolean
  settleScheduleRuns: boolean
  // Sub-threads one thread runs at once; more wait for a slot.
  subThreadsMax: number
  // How deep sub-threads nest: at 2, a sub-thread's own sub-thread cannot start more.
  subThreadDepth: number
  subThreadsOtherProviders: boolean
  subThreadsAutoClose: boolean
  coordinatorsApprove: boolean
  // 'system' follows the Mac's language, 'auto' lets Whisper detect it, anything else is an ISO 639-1 code.
  voiceLanguage: string
  voiceModel: string
  voiceMicrophone: string
  voiceRemoveFillers: boolean
  voiceDictionary: Array<DictationTerm>
  voiceSilenceStop: SilenceStop
  voiceUseGpu: boolean
  voiceKeepLoaded: KeepLoaded
  voiceAnywhere: boolean
  voiceAnywhereKey: TriggerKey | 'default'
  commitEditFirst: boolean
  commitStyleHint: string
  // 'default' follows `defaultAgent`.
  commitAgent: CommitAgent
  // Empty means the commit agent's default instance.
  commitInstance: string
  // Empty means the provider's cheapest model.
  commitModel: string
  commitAskDefaultBranch: boolean
  prDraft: boolean
  prUseTemplate: boolean
  prFillWithAgent: boolean
  prOpenInBrowser: boolean
  mergeWith: MergeWith
  // The method of the last merge, for `mergeWith` 'last'; empty before the first.
  lastMergeMethod: string
  agentCredits: AgentCredits
  keepMainUpToDate: boolean
  // An absolute folder; empty is `<data dir>/worktrees`.
  worktreeLocation: string
  worktreeFromRemote: boolean
  worktreeBranchPrefix: string
  worktreeDeleteWithThread: boolean
  worktreeDeleteMerged: boolean
  worktreeDeleteInactive: boolean
  worktreeInactiveDays: number
  worktreeWhenSettled: WorktreeWhenSettled
  worktreeSettledDays: number
  // Source control providers switched on in Settings → Source control.
  scmProviders: Array<ScmProvider>
  terminalFontSize: number
  // Empty means the user's login shell.
  terminalShell: string
  terminalSuggestions: boolean
  terminalCopyOnSelect: boolean
  terminalRightClickPaste: boolean
  terminalScrollOnInput: boolean
  terminalOsc52: boolean
  terminalOptionAsAlt: OptionAsAlt
  terminalScrollSpeed: ScrollSpeed
  terminalFastScrollSpeed: FastScrollSpeed
  terminalScrollback: Scrollback
  terminalGpu: TerminalGpu
  terminalCursor: TerminalCursor
  terminalCursorBlink: boolean
  terminalLineHeight: TerminalLineHeight
  terminalBoldBright: boolean
  usageDisplay: UsageDisplay
  usageModelWindows: boolean
  pomodoroStart: PomodoroStart
  pomodoroFocusMinutes: number
  pomodoroBreakMinutes: number
  pomodoroLongBreak: boolean
  pomodoroLongBreakMinutes: number
  pomodoroLongBreakEvery: number
  pomodoroHoldSeconds: PomodoroHold
  pomodoroSound: boolean
  pomodoroPausesMusic: boolean
  simulatorsInTopBar: boolean
  simulatorColdBoot: boolean
  agentsUseSimulators: boolean
  autoCheckUpdates: boolean
  // The update version the automatic check already announced, so its toast shows once.
  skippedUpdateVersion: string
  // By project folder: whether the user lets its own compilers and build scripts run.
  projectChecks: Record<string, boolean>
  // By kind of file: how the user last looked at one in the editor.
  fileViews: Partial<Record<PreviewKind, FileView>>
}

export type SettingsField = keyof Settings

export type BooleanField = { [K in SettingsField]: Settings[K] extends boolean ? K : never }[SettingsField]

export type SettingsRowDef = {
  field: SettingsField
  title: MessageDescriptor
  description: MessageDescriptor
  stacked?: boolean
  // Rows with the same group share a titled card, in the order they first appear.
  group?: MessageDescriptor
  // Shown under the group's title; set on the group's first row.
  groupNote?: MessageDescriptor
  // Hidden while this switch is off.
  dependsOn?: BooleanField | ((settings: Settings) => boolean)
  macOnly?: boolean
  // More words search finds the row by, such as the section it was in before.
  keywords?: MessageDescriptor
}

export type SettingsSectionDef = {
  id: string
  label: MessageDescriptor
  description: MessageDescriptor
  group: MessageDescriptor | null
  icon: LucideIcon
  rows: ReadonlyArray<SettingsRowDef>
  component?: SettingsSectionComponent
  // English and translated keywords both match, whatever the language.
  keywords?: MessageDescriptor
}

type SettingsSectionComponent =
  | 'providers'
  | 'voice'
  | 'music'
  | 'keybindings'
  | 'terminal'
  | 'projects'
  | 'archive'
  | 'memory'
  | 'editor'
  | 'snippets'
  | 'sourceControl'
  | 'simulators'
  | 'permissions'
  | 'devices'
  | 'services'
  | 'environments'
  | 'usage'
  | 'notifications'
  | 'appearance'
  | 'about'
  | 'orchestration'
  | 'worktrees'
  | 'general'

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id']

// `model` null is the instance's CLI default; its effort is always that model's default.
export type FallbackEntry = { instanceId: string; model: string | null }
