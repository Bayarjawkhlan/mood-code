import { isMacOS } from '@/lib/utils'
import { OTHER_ROWS, SETTINGS_SECTIONS } from './constants'
import { DEFAULT_SETTINGS } from './store'
import type { Settings, SettingsField, SettingsRowDef, SettingsSection } from './types'
import { getSection, rowsOf } from './utils'

// Accounts, themes, formatters the user wrote and things the app remembers: not settings that have a default to go back to.
export const NOT_SETTINGS: ReadonlyArray<SettingsField> = [
  'defaultInstance',
  'commitInstance',
  'titleInstance',
  'userThemes',
  'pluginThemes',
  'themeOther',
  'customFormatters',
  'snippets',
  'skippedUpdateVersion',
  'projectChecks',
  'fileViews',
  'lastMergeMethod'
]

// Fields one control writes together: a changed account marks the agent's row.
const MARKED_WITH: Partial<Record<SettingsField, ReadonlyArray<SettingsField>>> = {
  defaultAgent: ['defaultInstance'],
  commitAgent: ['commitInstance'],
  titleAgent: ['titleInstance']
}

// A model belongs to its agent, so it cannot stay when the agent changes.
const RESET_WITH: Partial<Record<SettingsField, ReadonlyArray<SettingsField>>> = {
  defaultAgent: ['defaultInstance', 'defaultModel', 'defaultEffort'],
  defaultModel: ['defaultEffort'],
  commitAgent: ['commitInstance', 'commitModel'],
  titleAgent: ['titleInstance', 'titleModel'],
  jobReviewer: ['jobReviewerModel']
}

// Read apart, a model or an effort would land on another agent.
const TRAVEL_TOGETHER: ReadonlyArray<ReadonlyArray<SettingsField>> = [
  ['defaultAgent', 'defaultModel', 'defaultEffort'],
  ['commitAgent', 'commitModel'],
  ['titleAgent', 'titleModel']
]

export const withTravelMates = (fields: ReadonlyArray<SettingsField>) => [
  ...new Set(fields.flatMap((field) => TRAVEL_TOGETHER.find((mates) => mates.includes(field)) ?? [field]))
]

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

// What `patch` changes in `current`. A new agent or model does not keep what hung on the old one: such a field gets the
// patch's value, or its default when the patch does not name it.
export const completePatch = (current: Settings, patch: Partial<Settings>): Partial<Settings> => {
  const isNew = (field: SettingsField) => field in patch && !sameValue(patch[field], current[field])
  const moved = (Object.keys(RESET_WITH) as Array<SettingsField>).filter(isNew)
  const full: Settings = { ...current, ...defaultsOf(moved), ...patch }
  return pick(
    full,
    (Object.keys(full) as Array<SettingsField>).filter((field) => !sameValue(full[field], current[field]))
  )
}

export const sectionFields = (id: SettingsSection) => rowsOf(getSection(id)).map((row) => row.field)

export const isSectionDefault = (settings: Settings, id: SettingsSection) =>
  sectionFields(id).every((field) => !isChanged(settings, field))
