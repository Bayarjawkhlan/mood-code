import { isRecord } from '@/lib/parse'
import { NOT_SETTINGS, changedFields, completePatch, pick, sameValue, withTravelMates } from './changed'
import { NEW_THREAD_PROJECT, THEMES } from './constants'
import { parseSettings } from './parse'
import { DEFAULT_SETTINGS } from './store'
import type { Settings, SettingsField } from './types'

const FILE_KIND = 'mood-code-settings'

const FILE_VERSION = 1

// About this computer or its accounts: folders, a microphone's name, connections, a downloaded model, a key every app
// is watched for.
const LOCAL_FIELDS: ReadonlyArray<SettingsField> = [
  ...NOT_SETTINGS,
  'fallbackChain',
  'worktreeLocation',
  'terminalShell',
  'voiceMicrophone',
  'voiceModel',
  'voiceAnywhere',
  'voiceAnywhereKey',
  'jobReviewer',
  'jobReviewerModel'
]

// Free text that often holds somebody's name: a file that names it is read, but none is written.
const PRIVATE_FIELDS: ReadonlyArray<SettingsField> = ['commitStyleHint', 'worktreeBranchPrefix', 'voiceDictionary']

const canTravel = (field: SettingsField, value: unknown) => {
  if (LOCAL_FIELDS.includes(field)) return false
  if (field === 'newThreadProject') return Object.values(NEW_THREAD_PROJECT).some((choice) => choice === value)
  if (field === 'theme') return THEMES.some((theme) => theme.id === value)
  return true
}

export const settingsFileText = (settings: Settings) => {
  const fields = withTravelMates(changedFields(settings)).filter(
    (field) => canTravel(field, settings[field]) && !PRIVATE_FIELDS.includes(field)
  )
  const values = Object.fromEntries(fields.map((field) => [field, settings[field]]))
  return `${JSON.stringify({ kind: FILE_KIND, version: FILE_VERSION, settings: values }, null, 2)}\n`
}

export type SettingsFile =
  | { kind: 'unreadable' }
  | { kind: 'newer' }
  | { kind: 'read'; changes: Partial<Settings>; fields: Array<SettingsField>; skipped: Array<string> }

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const isField = (key: string): key is SettingsField => Object.hasOwn(DEFAULT_SETTINGS, key)

export const readSettingsFile = (text: string, current: Settings): SettingsFile => {
  const file = parseJson(text)
  if (!isRecord(file) || file.kind !== FILE_KIND || !isRecord(file.settings)) return { kind: 'unreadable' }
  if (typeof file.version === 'number' && file.version > FILE_VERSION) return { kind: 'newer' }

  const given = Object.entries(file.settings)
  const known = given.filter((entry): entry is [SettingsField, unknown] => {
    const [key, value] = entry
    return isField(key) && canTravel(key, value)
  })
  // Over the current values, because a file without them reads like a state from an older version and is migrated.
  const parsed = parseSettings({ ...current, ...Object.fromEntries(known) })
  const readable = known.filter(
    ([field, value]) => sameValue(parsed[field], value) || !sameValue(parsed[field], DEFAULT_SETTINGS[field])
  )
  const readFields = readable.map(([field]) => field)
  const changes = completePatch(current, pick(parsed, readFields))
  const readKeys = new Set<string>(readFields)
  return {
    kind: 'read',
    changes,
    // The account goes with its agent's row, which shows it.
    fields: (Object.keys(changes) as Array<SettingsField>).filter((field) => !NOT_SETTINGS.includes(field)),
    skipped: given.map(([key]) => key).filter((key) => !readKeys.has(key))
  }
}
