import type { MessageDescriptor } from '@lingui/core'
import { t } from '@lingui/core/macro'
import { FILE_VIEWS, PREVIEW_KINDS } from '@mood-code/viewers/kinds'
import type { FileView, PreviewKind } from '@mood-code/viewers/kinds'
import { parseSuggestionProvider, parseSuggestionSetups } from '@/features/code-suggestions/setup'
import { parseCustomFormatters, parseFormatterTools } from '@/features/formatter/utils'
import type { ModelChoice } from '@/features/models/types'
import { MAX_SOUND_VOLUME, NOTIFICATION_SOUNDS } from '@/features/notifications/constants'
import { migrateNotificationMode } from '@/features/notifications/rules'
import { parseSidebarItems } from '@/features/sidebar/nav'
import { parseCardLines, parseRowLayout } from '@/features/sidebar/row-layout'
import { parseUserSnippets } from '@/features/snippets/library'
import { parseScmProviders } from '@/features/source-control/store'
import { parsePluginThemes, parseUserThemes } from '@/features/themes/utils'
import { parseDictionary, parseVoiceLanguage } from '@/features/voice/dictionary'
import { parseTriggerKey } from '@/features/voice/trigger-key'
import {
  DEFAULT_SNOOZE_PRESETS,
  MAX_SNOOZE_MINUTES,
  MAX_SNOOZE_PRESETS,
  SNOOZE_DAYS
} from '@/features/workspace/constants'
import type { SnoozePreset } from '@/features/workspace/types'
import { i18n, searchText } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { Access, AgentKind, FontFamily, ProviderInstance } from '@/lib/ipc'
import { isRecord, parseList } from '@/lib/parse'
import {
  ACCESS_OPTIONS,
  AGENT_CREDITS_OPTIONS,
  AUTO_SAVE_OPTIONS,
  AUTO_SETTLE_DAYS,
  CHAT_WIDTH_OPTIONS,
  CHEAPEST_MODEL,
  CONTRAST_OPTIONS,
  DEFAULT_CODE_FONT,
  DEFAULT_INTERFACE_FONT,
  DIFF_COLOR_OPTIONS,
  DIFF_CONTEXT_OPTIONS,
  DIFF_FILES_OPTIONS,
  DIFF_LAYOUT_OPTIONS,
  EDITOR_INDENT_OPTIONS,
  EDITOR_WHITESPACE_OPTIONS,
  ENTER_WHILE_WORKING_OPTIONS,
  FAST_SCROLL_SPEED_OPTIONS,
  FONT_FALLBACKS,
  HTML_PAGE_OPTIONS,
  INTERFACE_FONT_SIZES,
  KEEP_LOADED_OPTIONS,
  LANGUAGE_OPTIONS,
  LEGACY_ACCESS,
  LEGACY_DEFAULT_FONTS,
  MERGE_WITH_OPTIONS,
  MOTION_OPTIONS,
  MUSIC_PLACE_OPTIONS,
  OPEN_THREAD_OPTIONS,
  OPTION_AS_ALT_OPTIONS,
  PAGE_LINKS,
  POMODORO_BREAK_MINUTES,
  POMODORO_FOCUS_MINUTES,
  POMODORO_HOLD_OPTIONS,
  POMODORO_LONG_BREAK_EVERY,
  POMODORO_START_OPTIONS,
  PROJECT_ORDER_OPTIONS,
  QUIT_OPTIONS,
  ROW_SPACING_OPTIONS,
  SCROLLBACK_OPTIONS,
  SCROLL_SPEED_OPTIONS,
  SEND_WITH_OPTIONS,
  SETTINGS_SECTIONS,
  SILENCE_STOP_OPTIONS,
  SUB_THREADS_MAX,
  SUB_THREAD_DEPTH,
  TERMINAL_CURSOR_OPTIONS,
  TERMINAL_GPU_OPTIONS,
  TERMINAL_LINE_HEIGHT_OPTIONS,
  THREAD_ORDER_OPTIONS,
  THREAD_TIME_OPTIONS,
  TIME_FORMAT_OPTIONS,
  TOOL_CALL_OPTIONS,
  UPDATE_IMPORTS_OPTIONS,
  USAGE_DISPLAY_OPTIONS,
  VOICE_LANGUAGE_CODES,
  VOICE_MODELS,
  WORKTREE_INACTIVE_DAYS
} from './constants'
import { parseFallbackChain } from './fallback-chain'
import { optionOr, parseThreadTree } from './options'
import { DEFAULT_SETTINGS } from './store'
import type { CommitAgent, Settings, SettingsField, SettingsRowDef, SettingsSection, SettingsSectionDef } from './types'

type SectionEntry = (typeof SETTINGS_SECTIONS)[number]

export const rowsOf = (section: SectionEntry): ReadonlyArray<SettingsRowDef> => section.rows

export const settingsRow = (field: SettingsField) =>
  SETTINGS_SECTIONS.flatMap(rowsOf).find((row) => row.field === field)

export const componentOf = (section: SettingsSectionDef) => section.component ?? null

export const getSection = (id: SettingsSection): SectionEntry =>
  SETTINGS_SECTIONS.find((section) => section.id === id) ?? SETTINGS_SECTIONS[0]

export const navGroups = () =>
  SETTINGS_SECTIONS.reduce<Array<{ label: SectionEntry['group']; sections: Array<SectionEntry> }>>(
    (groups, section) => {
      const last = groups.at(-1)
      if (last && last.label?.id === section.group?.id) last.sections.push(section)
      else groups.push({ label: section.group, sections: [section] })
      return groups
    },
    []
  )

export const searchPageLinks = (query: string) => {
  const needle = query.trim().toLowerCase()
  return PAGE_LINKS.filter((link) => [link.label, link.keywords].some((text) => searchText(text).includes(needle)))
}

export const matchesQuery = (row: SettingsRowDef, query: string) => {
  const needle = query.trim().toLowerCase()
  return [row.title, row.description, row.group ?? '', row.keywords ?? ''].some((text) =>
    searchText(text).includes(needle)
  )
}

export const searchRows = (query: string) => {
  const needle = query.trim().toLowerCase()
  return SETTINGS_SECTIONS.map((entry) => {
    const section: SettingsSectionDef = entry
    const sectionMatches =
      searchText(section.label).includes(needle) ||
      (section.keywords ? searchText(section.keywords) : '').includes(needle)
    const rows = rowsOf(entry)
    const matchedRows = rows.filter((row) => matchesQuery(row, query))
    return {
      section: entry,
      // A matching section that is more than rows shows whole, so its custom part is reachable from search.
      isWhole: sectionMatches && section.component !== undefined,
      rows: matchedRows.length > 0 || !sectionMatches ? matchedRows : rows
    }
  }).filter((match) => match.isWhole || match.rows.length > 0)
}

export const rowGroups = (rows: ReadonlyArray<SettingsRowDef>) =>
  rows.reduce<Array<{ label: MessageDescriptor | null; note: MessageDescriptor | null; rows: Array<SettingsRowDef> }>>(
    (groups, row) => {
      const label = row.group ?? null
      const last = groups.at(-1)
      if (last && last.label?.id === label?.id) last.rows.push(row)
      else groups.push({ label, note: row.groupNote ?? null, rows: [row] })
      return groups
    },
    []
  )

export const voiceLanguageOptions = () => {
  const names = new Intl.DisplayNames([i18n.locale], { type: 'language' })
  const languages = VOICE_LANGUAGE_CODES.map((code) => ({ id: code as string, label: names.of(code) ?? code })).sort(
    (a, b) => a.label.localeCompare(b.label, i18n.locale)
  )
  return [{ id: 'auto', label: t`Detect automatically` }, ...languages]
}

// Null lets the speech model find out the language.
export const voiceLanguageCode = (setting: string) => (setting === 'auto' ? null : setting)

// The default agent writes commit messages only when it is Claude or Codex; otherwise Claude does.
export const commitProvider = (commitAgent: CommitAgent, defaultAgent: AgentKind): 'claude' | 'codex' => {
  if (commitAgent !== 'default') return commitAgent
  return defaultAgent === 'codex' ? 'codex' : 'claude'
}

export const hasSmallModel = (kind: AgentKind): kind is keyof typeof CHEAPEST_MODEL => kind in CHEAPEST_MODEL

export const commitInstanceOf = (
  kind: AgentKind,
  instanceId: string,
  instances: ReadonlyArray<ProviderInstance>
): ProviderInstance | undefined => {
  const enabled = instances.filter((instance) => instance.kind === kind && instance.enabled)
  return (
    enabled.find((instance) => instance.id === instanceId) ??
    enabled.find((instance) => instance.configDir === null) ??
    enabled[0]
  )
}

// What a new thread starts with once the default changes; null when the default agent has no enabled connection.
export const defaultChoiceOf = (settings: Settings, instances: ReadonlyArray<ProviderInstance>): ModelChoice | null => {
  const { defaultAgent, defaultInstance, defaultModel, defaultEffort, access } = settings
  const instance = commitInstanceOf(defaultAgent, defaultInstance, instances)
  if (!instance) return null
  return {
    instanceId: instance.id,
    model: defaultModel === '' ? null : defaultModel,
    effort: defaultModel === '' || defaultEffort === '' ? null : defaultEffort,
    fast: false,
    ultracode: false,
    access
  }
}

export const formatMegabytes = (bytes: number) => {
  const megabytes = Math.round(bytes / 1_000_000)
  return t`${megabytes} MB`
}

// Accepts the three levels saved before the four existed, whatever state version they come from.
export const parseAccess = (value: unknown): Access | null => {
  const legacy = Object.entries(LEGACY_ACCESS).find(([old]) => old === value)?.[1]
  return legacy ?? ACCESS_OPTIONS.find((option) => option.id === value)?.id ?? null
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export const parseSnoozePreset = (raw: unknown): SnoozePreset | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const preset = raw as Record<string, unknown>
  if (preset.kind === 'after') {
    const { minutes } = preset
    return typeof minutes === 'number' && Number.isInteger(minutes) && minutes >= 1 && minutes <= MAX_SNOOZE_MINUTES
      ? { kind: 'after', minutes }
      : null
  }
  const day = SNOOZE_DAYS.find((candidate) => candidate === preset.day)
  if (preset.kind !== 'at' || !day || typeof preset.time !== 'string' || !TIME.test(preset.time)) return null
  return { kind: 'at', day, time: preset.time }
}

// An empty or unreadable list falls back to the defaults, so every snooze menu has choices.
const parseSnoozePresets = (raw: unknown): Array<SnoozePreset> => {
  const presets = Array.isArray(raw)
    ? raw.map(parseSnoozePreset).filter((preset): preset is SnoozePreset => preset !== null)
    : []
  return presets.length > 0 ? presets.slice(0, MAX_SNOOZE_PRESETS) : [...DEFAULT_SNOOZE_PRESETS]
}

const clampVolume = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(MAX_SOUND_VOLUME, Math.max(0, Math.round(value)))
    : DEFAULT_SETTINGS.notifySoundVolume

export const clampSettleDays = (value: number) =>
  Math.min(AUTO_SETTLE_DAYS.max, Math.max(AUTO_SETTLE_DAYS.min, Math.round(value)))

const clampTo = (value: unknown, range: { min: number; max: number }, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(range.max, Math.max(range.min, Math.round(value)))
    : fallback

export const clampSubThreadsMax = (value: unknown) => clampTo(value, SUB_THREADS_MAX, DEFAULT_SETTINGS.subThreadsMax)

export const clampSubThreadDepth = (value: unknown) => clampTo(value, SUB_THREAD_DEPTH, DEFAULT_SETTINGS.subThreadDepth)

export const clampInactiveDays = (value: number) =>
  Math.min(WORKTREE_INACTIVE_DAYS.max, Math.max(WORKTREE_INACTIVE_DAYS.min, Math.round(value)))

const parseProjectChecks = (raw: unknown): Record<string, boolean> =>
  isRecord(raw)
    ? Object.fromEntries(
        Object.entries(raw).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean')
      )
    : {}

const parseFileViews = (raw: unknown): Partial<Record<PreviewKind, FileView>> =>
  isRecord(raw)
    ? Object.fromEntries(
        PREVIEW_KINDS.flatMap((kind) => {
          const view = FILE_VIEWS.find((known) => known === raw[kind])
          return view ? [[kind, view]] : []
        })
      )
    : {}

export const parseSettingsAdditions = (stored: Record<string, unknown>) => {
  const { notifySound, quitMode, threadTimes, timeFormat, language, chatWidth, sendWith, toolCalls, htmlPages } =
    DEFAULT_SETTINGS
  const { diffLayout, editorIndent, editorWhitespace, autoSave, updateImportsOnMove } = DEFAULT_SETTINGS
  const { diffContext, diffColors, usageDisplay } = DEFAULT_SETTINGS
  const { terminalOptionAsAlt, terminalScrollSpeed, terminalFastScrollSpeed, terminalScrollback, terminalGpu } =
    DEFAULT_SETTINGS
  const { voiceModel, voiceSilenceStop, voiceKeepLoaded } = DEFAULT_SETTINGS
  const fontSize = INTERFACE_FONT_SIZES.find((size) => size === stored.interfaceFontSize)
  const days = stored.autoSettleDays
  const inactiveDays = stored.worktreeInactiveDays
  const font = typeof stored.codeFontFamily === 'string' ? stored.codeFontFamily.trim() : ''
  const uiFont = typeof stored.interfaceFontFamily === 'string' ? stored.interfaceFontFamily.trim() : ''
  return {
    ...migrateNotificationMode(stored),
    notifySound: optionOr(stored.notifySound, NOTIFICATION_SOUNDS, notifySound),
    notifySoundVolume: clampVolume(stored.notifySoundVolume),
    quitMode: optionOr(stored.quitMode, QUIT_OPTIONS, quitMode),
    // Before `threadTimes`, `timeFormat` held its choice, with 'system' for the clock; its 'system' means otherwise now.
    ...('threadTimes' in stored
      ? {
          threadTimes: optionOr(stored.threadTimes, THREAD_TIME_OPTIONS, threadTimes),
          timeFormat: optionOr(stored.timeFormat, TIME_FORMAT_OPTIONS, timeFormat)
        }
      : { threadTimes: stored.timeFormat === 'system' ? ('clock' as const) : threadTimes, timeFormat }),
    ...parseThreadTree(stored),
    language: optionOr(stored.language, LANGUAGE_OPTIONS, language),
    chatWidth: optionOr(stored.chatWidth, CHAT_WIDTH_OPTIONS, chatWidth),
    sendWith: optionOr(stored.sendWith, SEND_WITH_OPTIONS, sendWith),
    toolCalls: optionOr(stored.toolCalls, TOOL_CALL_OPTIONS, toolCalls),
    htmlPages: optionOr(stored.htmlPages, HTML_PAGE_OPTIONS, htmlPages),
    editorIndent: optionOr(stored.editorIndent, EDITOR_INDENT_OPTIONS, editorIndent),
    editorWhitespace: optionOr(stored.editorWhitespace, EDITOR_WHITESPACE_OPTIONS, editorWhitespace),
    autoSave: optionOr(stored.autoSave, AUTO_SAVE_OPTIONS, autoSave),
    updateImportsOnMove: optionOr(stored.updateImportsOnMove, UPDATE_IMPORTS_OPTIONS, updateImportsOnMove),
    diffLayout: optionOr(stored.diffLayout, DIFF_LAYOUT_OPTIONS, diffLayout),
    diffContext: optionOr(stored.diffContext, DIFF_CONTEXT_OPTIONS, diffContext),
    diffColors: optionOr(stored.diffColors, DIFF_COLOR_OPTIONS, diffColors),
    // Diff tabs wrapped with the editor before they had their own switch.
    diffWordWrap: typeof stored.diffWordWrap === 'boolean' ? stored.diffWordWrap : stored.editorWordWrap === true,
    usageDisplay: optionOr(stored.usageDisplay, USAGE_DISPLAY_OPTIONS, usageDisplay),
    snoozePresets: parseSnoozePresets(stored.snoozePresets),
    fallbackChain: parseFallbackChain(stored.fallbackChain),
    terminalOptionAsAlt: optionOr(stored.terminalOptionAsAlt, OPTION_AS_ALT_OPTIONS, terminalOptionAsAlt),
    terminalScrollSpeed: optionOr(stored.terminalScrollSpeed, SCROLL_SPEED_OPTIONS, terminalScrollSpeed),
    terminalFastScrollSpeed: optionOr(
      stored.terminalFastScrollSpeed,
      FAST_SCROLL_SPEED_OPTIONS,
      terminalFastScrollSpeed
    ),
    terminalScrollback: optionOr(stored.terminalScrollback, SCROLLBACK_OPTIONS, terminalScrollback),
    terminalGpu: optionOr(stored.terminalGpu, TERMINAL_GPU_OPTIONS, terminalGpu),
    voiceModel: VOICE_MODELS.some((model) => model.id === stored.voiceModel) ? String(stored.voiceModel) : voiceModel,
    voiceLanguage: parseVoiceLanguage(stored.voiceLanguage, VOICE_LANGUAGE_CODES),
    voiceDictionary: parseDictionary(stored.voiceDictionary),
    voiceSilenceStop: optionOr(stored.voiceSilenceStop, SILENCE_STOP_OPTIONS, voiceSilenceStop),
    voiceKeepLoaded: optionOr(stored.voiceKeepLoaded, KEEP_LOADED_OPTIONS, voiceKeepLoaded),
    voiceAnywhereKey: parseTriggerKey(stored.voiceAnywhereKey),
    interfaceFontSize: fontSize ?? DEFAULT_SETTINGS.interfaceFontSize,
    autoSettleDays:
      typeof days === 'number' && Number.isFinite(days) ? clampSettleDays(days) : DEFAULT_SETTINGS.autoSettleDays,
    worktreeInactiveDays:
      typeof inactiveDays === 'number' && Number.isFinite(inactiveDays)
        ? clampInactiveDays(inactiveDays)
        : DEFAULT_SETTINGS.worktreeInactiveDays,
    subThreadsMax: clampSubThreadsMax(stored.subThreadsMax),
    subThreadDepth: clampSubThreadDepth(stored.subThreadDepth),
    codeFontFamily: font && !LEGACY_DEFAULT_FONTS.includes(font) ? font : DEFAULT_CODE_FONT,
    interfaceFontFamily: uiFont && !LEGACY_DEFAULT_FONTS.includes(uiFont) ? uiFont : DEFAULT_INTERFACE_FONT,
    userThemes: parseUserThemes(stored.userThemes),
    pluginThemes: parsePluginThemes(stored.pluginThemes),
    hiddenTabs: parseList(stored.hiddenTabs, (id) => (typeof id === 'string' ? id : null)),
    customFormatters: parseCustomFormatters(stored.customFormatters),
    snippets: parseUserSnippets(stored.snippets),
    disabledFormatters: parseFormatterTools(stored.disabledFormatters),
    codeSuggestionProvider: parseSuggestionProvider(stored.codeSuggestionProvider),
    codeSuggestionSetups: parseSuggestionSetups(stored.codeSuggestionSetups),
    projectChecks: parseProjectChecks(stored.projectChecks),
    fileViews: parseFileViews(stored.fileViews),
    scmProviders: parseScmProviders(stored.scmProviders),
    sidebarItems: parseSidebarItems(stored.sidebarItems),
    musicPlace: optionOr(stored.musicPlace, MUSIC_PLACE_OPTIONS, DEFAULT_SETTINGS.musicPlace),
    rowLayout: parseRowLayout(stored.rowLayout),
    rowSpacing: optionOr(stored.rowSpacing, ROW_SPACING_OPTIONS, DEFAULT_SETTINGS.rowSpacing),
    hoverCardLines: parseCardLines(stored.hoverCardLines),
    terminalFontFamily: typeof stored.terminalFontFamily === 'string' ? stored.terminalFontFamily.trim() : '',
    contrast: optionOr(stored.contrast, CONTRAST_OPTIONS, DEFAULT_SETTINGS.contrast),
    motion: optionOr(stored.motion, MOTION_OPTIONS, DEFAULT_SETTINGS.motion),
    terminalCursor: optionOr(stored.terminalCursor, TERMINAL_CURSOR_OPTIONS, DEFAULT_SETTINGS.terminalCursor),
    terminalLineHeight: optionOr(
      stored.terminalLineHeight,
      TERMINAL_LINE_HEIGHT_OPTIONS,
      DEFAULT_SETTINGS.terminalLineHeight
    ),
    enterWhileWorking: optionOr(
      stored.enterWhileWorking,
      ENTER_WHILE_WORKING_OPTIONS,
      DEFAULT_SETTINGS.enterWhileWorking
    ),
    openThreadAt: optionOr(stored.openThreadAt, OPEN_THREAD_OPTIONS, DEFAULT_SETTINGS.openThreadAt),
    diffFilesStart: optionOr(stored.diffFilesStart, DIFF_FILES_OPTIONS, DEFAULT_SETTINGS.diffFilesStart),
    mergeWith: optionOr(stored.mergeWith, MERGE_WITH_OPTIONS, DEFAULT_SETTINGS.mergeWith),
    agentCredits: optionOr(stored.agentCredits, AGENT_CREDITS_OPTIONS, DEFAULT_SETTINGS.agentCredits),
    pomodoroStart: optionOr(stored.pomodoroStart, POMODORO_START_OPTIONS, DEFAULT_SETTINGS.pomodoroStart),
    pomodoroHoldSeconds: optionOr(
      stored.pomodoroHoldSeconds,
      POMODORO_HOLD_OPTIONS,
      DEFAULT_SETTINGS.pomodoroHoldSeconds
    ),
    pomodoroFocusMinutes: clampTo(
      stored.pomodoroFocusMinutes,
      POMODORO_FOCUS_MINUTES,
      DEFAULT_SETTINGS.pomodoroFocusMinutes
    ),
    pomodoroBreakMinutes: clampTo(
      stored.pomodoroBreakMinutes,
      POMODORO_BREAK_MINUTES,
      DEFAULT_SETTINGS.pomodoroBreakMinutes
    ),
    pomodoroLongBreakMinutes: clampTo(
      stored.pomodoroLongBreakMinutes,
      POMODORO_BREAK_MINUTES,
      DEFAULT_SETTINGS.pomodoroLongBreakMinutes
    ),
    pomodoroLongBreakEvery: clampTo(
      stored.pomodoroLongBreakEvery,
      POMODORO_LONG_BREAK_EVERY,
      DEFAULT_SETTINGS.pomodoroLongBreakEvery
    ),
    projectOrder: optionOr(stored.projectOrder, PROJECT_ORDER_OPTIONS, DEFAULT_SETTINGS.projectOrder),
    threadOrder: optionOr(stored.threadOrder, THREAD_ORDER_OPTIONS, DEFAULT_SETTINGS.threadOrder)
  } satisfies Partial<Settings>
}

export type FontKind = keyof typeof FONT_FALLBACKS

export const quoteFamily = (family: string) => `'${family.replaceAll('\\', '').replaceAll("'", "\\'")}'`

export const fontStack = (family: string, kind: FontKind) => `${quoteFamily(family)}, ${FONT_FALLBACKS[kind]}`

// The family a stack asks for first, as the font picker shows it.
export const firstFamily = (stack: string) =>
  (stack.split(',')[0] ?? '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replaceAll("\\'", "'")

let fontList: Promise<Array<FontFamily>> | null = null

// Rust scans the installed fonts once per run; a failed scan is tried again on the next open.
export const loadFonts = () => {
  fontList ??= ipc.fontsList().catch((error: unknown) => {
    fontList = null
    throw error
  })
  return fontList
}
