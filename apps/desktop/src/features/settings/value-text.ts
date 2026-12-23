import { t } from '@lingui/core/macro'
import { NOTIFICATION_SOUNDS } from '@/features/notifications/constants'
import { ROW_PRESET_OPTIONS } from '@/features/sidebar/constants'
import { presetOf } from '@/features/sidebar/row-layout'
import { customThemes, themeLabel } from '@/features/themes/utils'
import { translate } from '@/lib/i18n'
import type { Label } from '@/lib/i18n'
import { sameValue } from './changed'
import {
  ACCESS_OPTIONS,
  AGENT_CREDITS_OPTIONS,
  AGENT_OPTIONS,
  CHAT_WIDTH_OPTIONS,
  COMMIT_AGENT_OPTIONS,
  CONTRAST_OPTIONS,
  DIFF_COLOR_OPTIONS,
  DIFF_CONTEXT_OPTIONS,
  DIFF_FILES_OPTIONS,
  DIFF_LAYOUT_OPTIONS,
  ENTER_WHILE_WORKING_OPTIONS,
  FAST_SCROLL_SPEED_OPTIONS,
  HTML_PAGE_OPTIONS,
  IDE_SIDEBAR_SIDE_OPTIONS,
  KEEP_LOADED_OPTIONS,
  LANGUAGE_OPTIONS,
  MERGE_WITH_OPTIONS,
  MOTION_OPTIONS,
  NEW_THREAD_PROJECT,
  OPEN_THREAD_OPTIONS,
  OPTION_AS_ALT_OPTIONS,
  PROJECT_ORDER_OPTIONS,
  QUIT_OPTIONS,
  ROW_SPACING_OPTIONS,
  SCROLLBACK_OPTIONS,
  SCROLL_SPEED_OPTIONS,
  SEND_WITH_OPTIONS,
  SILENCE_STOP_OPTIONS,
  TERMINAL_CURSOR_OPTIONS,
  TERMINAL_GPU_OPTIONS,
  TERMINAL_LINE_HEIGHT_OPTIONS,
  THREAD_GROUPING_OPTIONS,
  THREAD_ORDER_OPTIONS,
  THREAD_TIME_OPTIONS,
  TIME_FORMAT_OPTIONS,
  TOOL_CALL_OPTIONS,
  USAGE_DISPLAY_OPTIONS,
  VOICE_MODELS,
  WORKTREE_SETTLED_OPTIONS
} from './constants'
import { DEFAULT_SETTINGS } from './store'
import type { Settings, SettingsField } from './types'
import { firstFamily, voiceLanguageOptions } from './utils'

const FIELD_OPTIONS: Partial<Record<SettingsField, ReadonlyArray<{ id: string; label: Label }>>> = {
  access: ACCESS_OPTIONS,
  defaultAgent: AGENT_OPTIONS,
  commitAgent: COMMIT_AGENT_OPTIONS,
  quitMode: QUIT_OPTIONS,
  rowSpacing: ROW_SPACING_OPTIONS,
  threadTimes: THREAD_TIME_OPTIONS,
  projectOrder: PROJECT_ORDER_OPTIONS,
  threadOrder: THREAD_ORDER_OPTIONS,
  threadGrouping: THREAD_GROUPING_OPTIONS,
  worktreeWhenSettled: WORKTREE_SETTLED_OPTIONS,
  timeFormat: TIME_FORMAT_OPTIONS,
  language: LANGUAGE_OPTIONS,
  chatWidth: CHAT_WIDTH_OPTIONS,
  ideSidebarSide: IDE_SIDEBAR_SIDE_OPTIONS,
  enterWhileWorking: ENTER_WHILE_WORKING_OPTIONS,
  openThreadAt: OPEN_THREAD_OPTIONS,
  sendWith: SEND_WITH_OPTIONS,
  toolCalls: TOOL_CALL_OPTIONS,
  htmlPages: HTML_PAGE_OPTIONS,
  diffFilesStart: DIFF_FILES_OPTIONS,
  mergeWith: MERGE_WITH_OPTIONS,
  agentCredits: AGENT_CREDITS_OPTIONS,
  diffLayout: DIFF_LAYOUT_OPTIONS,
  diffContext: DIFF_CONTEXT_OPTIONS,
  diffColors: DIFF_COLOR_OPTIONS,
  usageDisplay: USAGE_DISPLAY_OPTIONS,
  notifySound: NOTIFICATION_SOUNDS,
  terminalOptionAsAlt: OPTION_AS_ALT_OPTIONS,
  terminalScrollSpeed: SCROLL_SPEED_OPTIONS,
  terminalFastScrollSpeed: FAST_SCROLL_SPEED_OPTIONS,
  terminalScrollback: SCROLLBACK_OPTIONS,
  contrast: CONTRAST_OPTIONS,
  motion: MOTION_OPTIONS,
  terminalCursor: TERMINAL_CURSOR_OPTIONS,
  terminalLineHeight: TERMINAL_LINE_HEIGHT_OPTIONS,
  terminalGpu: TERMINAL_GPU_OPTIONS,
  voiceModel: VOICE_MODELS,
  voiceSilenceStop: SILENCE_STOP_OPTIONS,
  voiceKeepLoaded: KEEP_LOADED_OPTIONS
}

const projectText = (value: string) => {
  if (value === NEW_THREAD_PROJECT.active) return t`Active project`
  return value === NEW_THREAD_PROJECT.none ? t`No project` : t`One project`
}

export const settingValueText = (settings: Settings, field: SettingsField): string => {
  const value = settings[field]
  if (typeof value === 'boolean') return value ? t`On` : t`Off`
  if (typeof value === 'number') return String(value)
  if (field === 'rowLayout') {
    const preset = presetOf(settings.rowLayout)
    const option = ROW_PRESET_OPTIONS.find((candidate) => candidate.id === preset)
    return option ? translate(option.label) : t`Your own`
  }
  if (typeof value !== 'string') return sameValue(value, DEFAULT_SETTINGS[field]) ? t`Default` : t`Your own`

  const option = FIELD_OPTIONS[field]?.find((candidate) => candidate.id === value)
  if (option) {
    const label = translate(option.label)
    const hasAccount =
      (field === 'defaultAgent' && settings.defaultInstance) || (field === 'commitAgent' && settings.commitInstance)
    return hasAccount ? t`${label}, with a chosen account` : label
  }
  if (field === 'theme') return themeLabel(value, customThemes(settings))
  if (field === 'newThreadProject') return projectText(value)
  if (field === 'voiceLanguage') return voiceLanguageOptions().find((choice) => choice.id === value)?.label ?? value
  if (field === 'terminalFontFamily') return value ? firstFamily(value) : t`Same as code`
  if (field === 'codeFontFamily' || field === 'interfaceFontFamily') return firstFamily(value)
  return value.trim() || t`Not set`
}
