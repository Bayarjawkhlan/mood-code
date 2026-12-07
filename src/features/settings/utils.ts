import { toast } from 'sonner'

import { parseCustomFormatters, parseFormatterTools } from '@/features/formatter/store'
import { parseScmProviders } from '@/features/source-control/store'
import { parseUserThemes } from '@/features/themes/utils'
import { type Access, type AgentKind, type FontFamily, ipc, type ProviderInstance } from '@/lib/ipc'

import {
  ACCESS_OPTIONS,
  AUTO_SETTLE_DAYS,
  CHAT_WIDTH_OPTIONS,
  DEFAULT_CODE_FONT,
  DEFAULT_INTERFACE_FONT,
  DIFF_LAYOUT_OPTIONS,
  FONT_FALLBACKS,
  INTERFACE_FONT_SIZES,
  LEGACY_ACCESS,
  NOTIFICATION_OPTIONS,
  QUIT_OPTIONS,
  SEND_WITH_OPTIONS,
  SETTINGS_SECTIONS,
  TIME_FORMAT_OPTIONS,
  TOOL_CALL_OPTIONS,
  VOICE_LANGUAGE_CODES
} from './constants'
import { DEFAULT_SETTINGS, useSettings } from './store'
import type {
  CommitAgent,
  Settings,
  SettingsField,
  SettingsRowDef,
  SettingsSection,
  SettingsSectionDef
} from './types'

type SectionEntry = (typeof SETTINGS_SECTIONS)[number]

const rowsOf = (section: SectionEntry): readonly SettingsRowDef[] => section.rows

export const componentOf = (section: SettingsSectionDef) => section.component ?? null

export const getSection = (id: SettingsSection): SectionEntry =>
  SETTINGS_SECTIONS.find((section) => section.id === id) ?? SETTINGS_SECTIONS[0]

export const navGroups = () =>
  SETTINGS_SECTIONS.reduce<{ label: SectionEntry['group']; sections: SectionEntry[] }[]>((groups, section) => {
    const last = groups.at(-1)
    if (last && last.label === section.group) last.sections.push(section)
    else groups.push({ label: section.group, sections: [section] })
    return groups
  }, [])

export const searchRows = (query: string) => {
  const needle = query.trim().toLowerCase()
  return SETTINGS_SECTIONS.map((entry) => {
    const section: SettingsSectionDef = entry
    const sectionMatches =
      section.label.toLowerCase().includes(needle) || (section.keywords ?? '').includes(needle)
    return {
      section: entry,
      // A matching section that is more than rows shows whole, so its custom part is reachable from search.
      isWhole: sectionMatches && section.component !== undefined,
      rows: rowsOf(entry).filter(
        (row) =>
          sectionMatches || row.title.toLowerCase().includes(needle) || row.description.toLowerCase().includes(needle)
      )
    }
  }).filter((match) => match.isWhole || match.rows.length > 0)
}

const pick = (source: Settings, fields: SettingsField[]) =>
  Object.fromEntries(fields.map((field) => [field, source[field]])) as Partial<Settings>

export const sectionFields = (id: SettingsSection) => rowsOf(getSection(id)).map((row) => row.field)

export const isSectionDefault = (settings: Settings, id: SettingsSection) =>
  sectionFields(id).every((field) => settings[field] === DEFAULT_SETTINGS[field])

export const restoreSectionDefaults = (id: SettingsSection) => {
  const fields = sectionFields(id)
  const { update, ...current } = useSettings.getState()
  const previous = pick(current, fields)
  update(pick(DEFAULT_SETTINGS, fields))
  toast(`${getSection(id).label} settings restored to defaults`, {
    // The open dialog sets pointer-events: none on <body>, which the toaster inherits.
    className: 'pointer-events-auto',
    action: { label: 'Undo', onClick: () => useSettings.getState().update(previous) }
  })
}

export const voiceLanguageOptions = () => {
  const names = new Intl.DisplayNames(['en'], { type: 'language' })
  const system = names.of(new Intl.Locale(navigator.language).language) ?? navigator.language
  const languages = VOICE_LANGUAGE_CODES.map((code) => ({ id: code as string, label: names.of(code) ?? code })).sort(
    (a, b) => a.label.localeCompare(b.label)
  )
  return [{ id: 'system', label: `System (${system})` }, { id: 'auto', label: 'Detect automatically' }, ...languages]
}

// What `ipc.voiceTranscribe` takes for the `voiceLanguage` setting: a BCP 47 tag, or null to auto-detect.
export const voiceLanguageTag = (setting: string): string | null => {
  if (setting === 'auto') return null
  return setting === 'system' ? navigator.language : setting
}

// The default agent writes commit messages only when it is Claude or Codex; otherwise Claude does.
export const commitProvider = (commitAgent: CommitAgent, defaultAgent: AgentKind): 'claude' | 'codex' => {
  if (commitAgent !== 'default') return commitAgent
  return defaultAgent === 'codex' ? 'codex' : 'claude'
}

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

export const formatMegabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`

// Accepts the three levels saved before the four existed, whatever state version they come from.
export const parseAccess = (value: unknown): Access | null => {
  const legacy = Object.entries(LEGACY_ACCESS).find(([old]) => old === value)?.[1]
  return legacy ?? ACCESS_OPTIONS.find((option) => option.id === value)?.id ?? null
}

const optionOr = <T extends string>(value: unknown, options: ReadonlyArray<{ id: T }>, fallback: T): T =>
  options.find((option) => option.id === value)?.id ?? fallback

export const clampSettleDays = (value: number) =>
  Math.min(AUTO_SETTLE_DAYS.max, Math.max(AUTO_SETTLE_DAYS.min, Math.round(value)))

// `notifySystem` is the on/off switch that `notifications` replaced.
export const parseSettingsAdditions = (stored: Record<string, unknown>) => {
  const { notifications, quitMode, timeFormat, chatWidth, sendWith, toolCalls, diffLayout } = DEFAULT_SETTINGS
  const fontSize = INTERFACE_FONT_SIZES.find((size) => size === stored.interfaceFontSize)
  const days = stored.autoSettleDays
  const font = typeof stored.codeFontFamily === 'string' ? stored.codeFontFamily.trim() : ''
  const uiFont = typeof stored.interfaceFontFamily === 'string' ? stored.interfaceFontFamily.trim() : ''
  return {
    notifications: optionOr(
      stored.notifications,
      NOTIFICATION_OPTIONS,
      stored.notifySystem === false ? 'off' : notifications
    ),
    quitMode: optionOr(stored.quitMode, QUIT_OPTIONS, quitMode),
    timeFormat: optionOr(stored.timeFormat, TIME_FORMAT_OPTIONS, timeFormat),
    chatWidth: optionOr(stored.chatWidth, CHAT_WIDTH_OPTIONS, chatWidth),
    sendWith: optionOr(stored.sendWith, SEND_WITH_OPTIONS, sendWith),
    toolCalls: optionOr(stored.toolCalls, TOOL_CALL_OPTIONS, toolCalls),
    diffLayout: optionOr(stored.diffLayout, DIFF_LAYOUT_OPTIONS, diffLayout),
    interfaceFontSize: fontSize ?? DEFAULT_SETTINGS.interfaceFontSize,
    autoSettleDays:
      typeof days === 'number' && Number.isFinite(days) ? clampSettleDays(days) : DEFAULT_SETTINGS.autoSettleDays,
    codeFontFamily: font || DEFAULT_CODE_FONT,
    interfaceFontFamily: uiFont || DEFAULT_INTERFACE_FONT,
    userThemes: parseUserThemes(stored.userThemes),
    customFormatters: parseCustomFormatters(stored.customFormatters),
    disabledFormatters: parseFormatterTools(stored.disabledFormatters),
    scmProviders: parseScmProviders(stored.scmProviders)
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
