import {
  type KeyPair,
  fromBase64Url,
  generateKeyPair,
  keyPairFromSecret,
  toBase64Url
} from '@mood-code/protocol/client'
import * as SecureStore from 'expo-secure-store'

import { MOCK_DESKTOP } from '@/dev/flag'
import { randomBytes } from '@/lib/random'
import type { Language } from '@/locales/i18n'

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
}

export type Appearance = 'system' | 'light' | 'dark'

// `environment: null` is the desktop's own machine; a null filter shows every environment.
export type EnvironmentFilter = { environment: string | null }

export type AppSettings = {
  appearance: Appearance
  language: Language
  activeDesktopId: string | null
  environmentFilter: EnvironmentFilter | null
}

export const DEFAULT_SETTINGS: AppSettings = {
  appearance: 'system',
  language: 'system',
  activeDesktopId: null,
  environmentFilter: null
}

// Mock pairings live under their own keys so switching the dev flag never mixes them with real desktops.
const PREFIX = MOCK_DESKTOP ? 'mock.' : ''
const KEYS = {
  deviceKey: `${PREFIX}device.key`,
  desktops: `${PREFIX}desktops`,
  settings: `${PREFIX}settings`,
  desktop: (id: string) => `${PREFIX}desktop.${id}`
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
  const ids = (await readJson<string[]>(KEYS.desktops)) ?? []
  await writeJson(
    KEYS.desktops,
    ids.filter((existing) => existing !== id)
  )
}

export async function loadSettings(): Promise<AppSettings> {
  return { ...DEFAULT_SETTINGS, ...(await readJson<Partial<AppSettings>>(KEYS.settings)) }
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
