import { isMacOS } from '@/lib/utils'
import { OTHER_ROWS, SETTINGS_SECTIONS } from './constants'
import { DEFAULT_SETTINGS } from './store'
import type { Settings, SettingsField, SettingsRowDef, SettingsSection } from './types'
import { getSection, rowsOf } from './utils'

// Accounts, themes, formatters the user wrote and things the app remembers: not settings that have a default to go back to.
export const NOT_SETTINGS: ReadonlyArray<SettingsField> = [
  'defaultInstance',
  'commitInstance',
  'userThemes',
  'pluginThemes',
  'customFormatters',
  'skippedUpdateVersion',
  'lastMergeMethod'
]

// Fields one control writes together: a changed account marks the agent's row.
const MARKED_WITH: Partial<Record<SettingsField, ReadonlyArray<SettingsField>>> = {
  defaultAgent: ['defaultInstance'],
  commitAgent: ['commitInstance']
}

// A model belongs to its agent, so it cannot stay when the agent changes.
const RESET_WITH: Partial<Record<SettingsField, ReadonlyArray<SettingsField>>> = {
  defaultAgent: ['defaultInstance', 'defaultModel', 'defaultEffort'],
  defaultModel: ['defaultEffort'],
  commitAgent: ['commitInstance', 'commitModel']
}

// Lists load from state.json as new arrays, so they compare by value.
export const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

export const isChanged = (settings: Settings, field: SettingsField) =>
  [field, ...(MARKED_WITH[field] ?? [])].some((key) => !sameValue(settings[key], DEFAULT_SETTINGS[key]))

export type ChangedGroup = { section: (typeof SETTINGS_SECTIONS)[number] | null; rows: ReadonlyArray<SettingsRowDef> }

const groupRows = (isListed: (row: SettingsRowDef) => boolean): Array<ChangedGroup> =>
  [
    ...SETTINGS_SECTIONS.map((section) => ({ section, rows: rowsOf(section).filter(isListed) })),
    { section: null, rows: OTHER_ROWS.filter(isListed) }
  ].filter((group) => group.rows.length > 0)

export const groupsOf = (fields: ReadonlyArray<SettingsField>) => groupRows((row) => fields.includes(row.field))

// `kept` stay listed although they are back at their default, so a row does not vanish under the pointer.
export const changedGroups = (settings: Settings, kept: ReadonlyArray<SettingsField> = []) =>
  groupRows((row) => (!row.macOnly || isMacOS()) && (kept.includes(row.field) || isChanged(settings, row.field)))

export const changedFields = (settings: Settings) =>
  changedGroups(settings).flatMap((group) => group.rows.map((row) => row.field))

export const pick = (source: Settings, fields: Iterable<SettingsField>) =>
  Object.fromEntries(Array.from(fields, (field) => [field, source[field]])) as Partial<Settings>

const withCompanions = (fields: ReadonlyArray<SettingsField>) =>
  new Set(fields.flatMap((field) => [field, ...(RESET_WITH[field] ?? [])]))

export const defaultsOf = (fields: ReadonlyArray<SettingsField>) => pick(DEFAULT_SETTINGS, withCompanions(fields))

// A new agent takes its account and model along: what the patch does not name goes back to the default.
export const completePatch = (patch: Partial<Settings>): Partial<Settings> => ({
  ...defaultsOf((Object.keys(patch) as Array<SettingsField>).filter((field) => field in RESET_WITH)),
  ...patch
})

export const sectionFields = (id: SettingsSection) => rowsOf(getSection(id)).map((row) => row.field)

export const isSectionDefault = (settings: Settings, id: SettingsSection) =>
  sectionFields(id).every((field) => !isChanged(settings, field))
