import {
  type KeyPair,
  fromBase64Url,
  generateKeyPair,
  keyPairFromSecret,
  toBase64Url
} from '@mood-code/protocol/client'
import { DEFAULT_THEME_FAMILY, THEME_FAMILIES, type ThemeFamilyId } from '@mood-code/themes'
import type { FileView, PreviewKind } from '@mood-code/viewers/kinds'
import * as SecureStore from 'expo-secure-store'

import { DEFAULT_ROW_SETTINGS, type RowSettings, knownRowSettings } from '@/connection/row-settings'
import { MOCK_DESKTOP } from '@/dev/flag'
import { randomBytes } from '@/lib/random'
import { TEXT_SIZE } from '@/lib/text-size'
import type { Language } from '@/locales/i18n'
import type { ReviewNote } from '@/stores/notes'

export type DesktopRecord = {
  id: string
  publicKey: string
  deviceId: string
  machineName: string
  hosts: string[]
  port: number
  lastGoodHost: string | null
  pairedAt: number
  lastSeenAt: number | null
  appVersion: string | null
  // The last hello's capabilities, so pages gated on one stay put while the desktop is offline.
  capabilities?: string[]
  // The push token this desktop was given last; the desktop never sends one back to compare with.
  pushToken?: string | null
}

export type Appearance = 'system' | 'light' | 'dark'

// `environment: null` is the desktop's own machine; a null filter shows every environment.
export type EnvironmentFilter = { environment: string | null }

type ReturnKey = 'send' | 'newline'

export type ThreadGrouping = 'none' | 'project'

export type ThreadSorting = 'activity' | 'title'

export type SettledSection = 'collapsed' | 'expanded' | 'hidden'

// How long a passed device check counts before a risky action asks again.
export type IdentityAsk = 'always' | 'fiveMinutes' | 'never'

export type AppSettings = RowSettings & {
  appearance: Appearance
  language: Language
  activeDesktopId: string | null
  environmentFilter: EnvironmentFilter | null
  theme: ThemeFamilyId
  textSize: number
  terminalFontSize: number | null
  returnKey: ReturnKey
  // A BCP 47 tag the phone's speech recognizer knows; null follows the phone's first language.
  dictationLanguage: string | null
  threadGrouping: ThreadGrouping
  threadSorting: ThreadSorting
  settledSection: SettledSection
  confirmSettle: boolean
  openLastThread: boolean
  lastThreadId: string | null
  alertApprovals: boolean
  alertFinished: boolean
  alertFailed: boolean
  alertLimit: boolean
  push: boolean
  identityAsk: IdentityAsk
  foldedProjects: string[]
  botsFolded: boolean
  fileViews: Partial<Record<PreviewKind, FileView>>
}

export const DEFAULT_SETTINGS: AppSettings = {
  ...DEFAULT_ROW_SETTINGS,
  appearance: 'system',
  language: 'system',
  activeDesktopId: null,
  environmentFilter: null,
  theme: DEFAULT_THEME_FAMILY,
  textSize: TEXT_SIZE.default,
  terminalFontSize: null,
  returnKey: 'newline',
  dictationLanguage: null,
  threadGrouping: 'none',
  threadSorting: 'activity',
  settledSection: 'collapsed',
  confirmSettle: false,
  openLastThread: false,
  lastThreadId: null,
  alertApprovals: true,
  alertFinished: true,
  alertFailed: true,
  alertLimit: true,
  push: false,
  identityAsk: 'fiveMinutes',
  foldedProjects: [],
  botsFolded: false,
  fileViews: {}
}

// Mock pairings live under their own keys so switching the dev flag never mixes them with real desktops.
const PREFIX = MOCK_DESKTOP ? 'mock.' : ''
const KEYS = {
  deviceKey: `${PREFIX}device.key`,
  desktops: `${PREFIX}desktops`,
  settings: `${PREFIX}settings`,
  desktop: (id: string) => `${PREFIX}desktop.${id}`,
  notes: (desktopId: string) => `${PREFIX}notes.${desktopId}`
}

const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await SecureStore.getItemAsync(key, OPTIONS)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown) {
  return SecureStore.setItemAsync(key, JSON.stringify(value), OPTIONS)
}

function isDesktopRecord(value: unknown): value is DesktopRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Partial<DesktopRecord>
  return (
    typeof record.id === 'string' &&
    typeof record.publicKey === 'string' &&
    typeof record.deviceId === 'string' &&
    Array.isArray(record.hosts) &&
    typeof record.port === 'number'
  )
}

export async function loadDesktops(): Promise<DesktopRecord[]> {
  const ids = (await readJson<string[]>(KEYS.desktops)) ?? []
  const records = await Promise.all(ids.map((id) => readJson<unknown>(KEYS.desktop(id))))
  return records.filter(isDesktopRecord)
}

export async function saveDesktop(record: DesktopRecord) {
  await writeJson(KEYS.desktop(record.id), record)
  const ids = (await readJson<string[]>(KEYS.desktops)) ?? []
  if (!ids.includes(record.id)) await writeJson(KEYS.desktops, [...ids, record.id])
}

export async function removeDesktop(id: string) {
  await SecureStore.deleteItemAsync(KEYS.desktop(id), OPTIONS)
  await SecureStore.deleteItemAsync(KEYS.notes(id), OPTIONS)
  const ids = (await readJson<string[]>(KEYS.desktops)) ?? []
  await writeJson(
    KEYS.desktops,
    ids.filter((existing) => existing !== id)
  )
}

export async function loadNotes(desktopId: string): Promise<Record<string, ReviewNote[]>> {
  const saved = await readJson<Record<string, unknown>>(KEYS.notes(desktopId))
  return Object.fromEntries(
    Object.entries(saved ?? {}).filter((entry): entry is [string, ReviewNote[]] => Array.isArray(entry[1]))
  )
}

export function saveNotes(desktopId: string, notes: Record<string, ReviewNote[]>) {
  return writeJson(KEYS.notes(desktopId), notes)
}

export async function loadSettings(): Promise<AppSettings> {
  const saved = await readJson<Partial<AppSettings>>(KEYS.settings)
  const settings = { ...DEFAULT_SETTINGS, ...saved, ...knownRowSettings(saved ?? {}) }
  // A theme the desktop dropped since the phone saved it falls back to the default.
  const knownTheme = THEME_FAMILIES.some((family) => family.id === settings.theme)
  return knownTheme ? settings : { ...settings, theme: DEFAULT_THEME_FAMILY }
}

export function saveSettings(settings: AppSettings) {
  return writeJson(KEYS.settings, settings)
}

export async function loadDeviceKey(): Promise<KeyPair | null> {
  const secret = await SecureStore.getItemAsync(KEYS.deviceKey, OPTIONS)
  if (!secret) return null
  try {
    const bytes = fromBase64Url(secret)
    return bytes.length === 32 ? keyPairFromSecret(bytes) : null
  } catch {
    return null
  }
}

export async function removeDeviceKey() {
  await SecureStore.deleteItemAsync(KEYS.deviceKey, OPTIONS)
}

export async function ensureDeviceKey(): Promise<KeyPair> {
  const existing = await loadDeviceKey()
  if (existing) return existing
  const key = generateKeyPair(randomBytes)
  await SecureStore.setItemAsync(KEYS.deviceKey, toBase64Url(key.secretKey), OPTIONS)
  return key
}
