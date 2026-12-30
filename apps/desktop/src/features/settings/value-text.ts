import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { PROVIDERS, PROVIDER_IDS } from '@/features/code-suggestions/constants'
import { FORMATTER_CATALOG } from '@/features/formatter/constants'
import { useProviders } from '@/features/models/store'
import { NOTIFICATION_SOUNDS } from '@/features/notifications/constants'
import {
  CARD_LINE_LABELS,
  NAV_ITEMS,
  ROW_FORM_LABELS,
  ROW_ITEM_LABELS,
  ROW_PRESET_OPTIONS
} from '@/features/sidebar/constants'
import { ROW_LINES, presetOf } from '@/features/sidebar/row-layout'
import type { RowSlot } from '@/features/sidebar/row-layout'
import { PROVIDER_INFO } from '@/features/source-control/constants'
import { customThemes, themeLabel } from '@/features/themes/utils'
import { parseTriggerKey, triggerKeyText } from '@/features/voice/trigger-key'
import { durationLabel, snoozeDayLabel } from '@/features/workspace/utils'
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
  NEW_THREAD_PROJECT,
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
  titleAgent: TITLE_AGENT_OPTIONS,
  quitMode: QUIT_OPTIONS,
  pomodoroStart: POMODORO_START_OPTIONS,
  pomodoroHoldSeconds: POMODORO_HOLD_OPTIONS,
  rowSpacing: ROW_SPACING_OPTIONS,
  threadTimes: THREAD_TIME_OPTIONS,
  projectOrder: PROJECT_ORDER_OPTIONS,
  threadOrder: THREAD_ORDER_OPTIONS,
  threadGrouping: THREAD_GROUPING_OPTIONS,
  musicPlace: MUSIC_PLACE_OPTIONS,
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
  editorWhitespace: EDITOR_WHITESPACE_OPTIONS,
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

const reviewerText = (value: string) => {
  if (!value) return t`The builder’s own model`
  return useProviders.getState().instances.find(({ id }) => id === value)?.displayName ?? t`A connection that is gone`
}

const TAB_LABELS: Record<string, MessageDescriptor> = {
  files: msg`Files`,
  search: msg`Search`,
  git: msg`Git`,
  scripts: msg`Scripts`
}

const rowSlotText = (slot: RowSlot, { forms }: Settings['rowLayout']) => {
  const name = translate(ROW_ITEM_LABELS[slot].label)
  switch (slot) {
    case 'title':
      return `${name} (${translate(ROW_FORM_LABELS.title[forms.title])})`
    case 'branch':
      return `${name} (${translate(ROW_FORM_LABELS.branch[forms.branch])})`
    case 'project':
      return `${name} (${translate(ROW_FORM_LABELS.project[forms.project])})`
    case 'agent':
      return `${name} (${translate(ROW_FORM_LABELS.agent[forms.agent])})`
    default:
      return name
  }
}

const rowLayoutText = (layout: Settings['rowLayout']) => {
  const preset = ROW_PRESET_OPTIONS.find((option) => option.id === presetOf(layout))
  const lines = ROW_LINES.map((line) => layout[line].map((slot) => rowSlotText(slot, layout)).join(', '))
  const parts = preset ? [translate(preset.label)] : lines.filter((line) => line !== '')
  return [...parts, ...(layout.sameHeight ? [t`Same height for every row`] : [])].join('; ')
}

const shownFirst = (shown: ReadonlyArray<string>, restName: string, rest: ReadonlyArray<string>) =>
  [shown.join(', ') || t`None`, ...(rest.length > 0 ? [`${restName}: ${rest.join(', ')}`] : [])].join('; ')

// The address too: a settings file from somebody else could send the code elsewhere.
const setupsText = ({ codeSuggestionSetups }: Settings) =>
  PROVIDER_IDS.flatMap((provider) => {
    const { address, model, effort } = codeSuggestionSetups[provider] ?? {}
    const parts = [address, model, effort].filter(Boolean)
    return parts.length > 0 ? [`${translate(PROVIDERS[provider].name)}: ${parts.join(' ')}`] : []
  }).join(', ')

// Null for a setting that is no list.
const listText = (settings: Settings, field: SettingsField): string | null => {
  switch (field) {
    case 'rowLayout':
      return rowLayoutText(settings.rowLayout)
    case 'hoverCardLines': {
      const names = (isShown: boolean) =>
        settings.hoverCardLines
          .filter((line) => line.shown === isShown)
          .map((line) => translate(CARD_LINE_LABELS[line.id].label))
      return shownFirst(names(true), t`Hidden`, names(false))
    }
    case 'sidebarItems': {
      const names = (isPinned: boolean) =>
        settings.sidebarItems
          .filter((item) => item.pinned === isPinned)
          .map((item) => translate(NAV_ITEMS.find((page) => page.id === item.id)?.label ?? item.id))
      return shownFirst(names(true), t`More`, names(false))
    }
    case 'snoozePresets':
      return (
        settings.snoozePresets
          .map((preset) =>
            preset.kind === 'after' ? durationLabel(preset.minutes) : `${snoozeDayLabel(preset.day)} ${preset.time}`
          )
          .join(', ') || t`None`
      )
    case 'hiddenTabs':
      return settings.hiddenTabs.map((id) => translate(TAB_LABELS[id] ?? id)).join(', ') || t`None`
    case 'scmProviders':
      return settings.scmProviders.map((id) => PROVIDER_INFO[id].name).join(', ') || t`None`
    case 'codeSuggestionProvider': {
      const provider = settings.codeSuggestionProvider
      return provider === null ? t`None` : translate(PROVIDERS[provider].name)
    }
    case 'codeSuggestionSetups':
      return setupsText(settings) || t`None`
    case 'voiceDictionary':
      return settings.voiceDictionary.map((entry) => entry.term).join(', ') || t`None`
    case 'disabledFormatters':
      return settings.disabledFormatters.map((id) => FORMATTER_CATALOG[id].name).join(', ') || t`None`
    default:
      return null
  }
}

export const settingValueText = (settings: Settings, field: SettingsField): string => {
  const value = settings[field]
  if (typeof value === 'boolean') return value ? t`On` : t`Off`
  if (typeof value === 'number') return String(value)
  const list = listText(settings, field)
  if (list !== null) return list
  if (typeof value !== 'string') return sameValue(value, DEFAULT_SETTINGS[field]) ? t`Default` : t`Your own`

  const option = FIELD_OPTIONS[field]?.find((candidate) => candidate.id === value)
  if (option) {
    const label = translate(option.label)
    const hasAccount =
      (field === 'defaultAgent' && settings.defaultInstance) ||
      (field === 'commitAgent' && settings.commitInstance) ||
      (field === 'titleAgent' && settings.titleInstance)
    return hasAccount ? t`${label}, with a chosen account` : label
  }
  if (field === 'theme') return themeLabel(value, customThemes(settings))
  if (field === 'newThreadProject') return projectText(value)
  if (field === 'jobReviewer') return reviewerText(value)
  if (field === 'jobReviewerModel') return value || t`Its usual model`
  if (field === 'voiceLanguage') return voiceLanguageOptions().find((choice) => choice.id === value)?.label ?? value
  if (field === 'voiceAnywhereKey') return value === 'default' ? t`Default` : triggerKeyText(parseTriggerKey(value))
  if (field === 'terminalFontFamily') return value ? firstFamily(value) : t`Same as code`
  if (field === 'codeFontFamily' || field === 'interfaceFontFamily') return firstFamily(value)
  return value.trim() || t`Not set`
}
