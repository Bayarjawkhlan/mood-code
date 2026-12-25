import type { SuggestionKey, SuggestionProvider, SuggestionSetup } from '@/lib/ipc'
import { isRecord, oneOf, stringOr } from '@/lib/parse'
import { OLLAMA_ADDRESS, PROVIDERS, PROVIDER_IDS } from './constants'
import type { SavedSetup, SavedSetups, SuggestionChoice } from './types'

const NO_SETUP: SavedSetup = { address: '', model: '', effort: '' }

export type ReadAddress =
  | { type: 'empty' }
  | { type: 'address'; address: string }
  | { type: 'refused'; why: 'notWeb' | 'hasPassword' | 'unprotected' }

const LOCAL_HOST = /^(localhost|\[::1\]|127(\.\d{1,3}){3})$/

const urlOf = (text: string) => {
  try {
    return new URL(text)
  } catch {
    return null
  }
}

// The address is saved and exported with the settings, so nothing that can hold a key stays in it.
export const readAddress = (text: string): ReadAddress => {
  const trimmed = text.trim()
  if (trimmed === '') return { type: 'empty' }
  const url = urlOf(trimmed)
  if (!url || !/^https?:$/.test(url.protocol)) return { type: 'refused', why: 'notWeb' }
  if (url.username !== '' || url.password !== '') return { type: 'refused', why: 'hasPassword' }
  if (url.protocol === 'http:' && !LOCAL_HOST.test(url.hostname)) return { type: 'refused', why: 'unprotected' }
  return { type: 'address', address: `${url.origin}${url.pathname}`.replace(/\/+$/, '') }
}

export const parseSuggestionProvider = (raw: unknown) => oneOf(raw, PROVIDER_IDS, null)

const parseSetup = (raw: unknown): SavedSetup | null => {
  if (!isRecord(raw)) return null
  const read = readAddress(stringOr(raw.address, ''))
  return {
    address: read.type === 'address' ? read.address : '',
    model: stringOr(raw.model, '').trim(),
    effort: stringOr(raw.effort, '').trim()
  }
}

export const parseSuggestionSetups = (raw: unknown): SavedSetups => {
  if (!isRecord(raw)) return {}
  return Object.fromEntries(
    PROVIDER_IDS.flatMap((provider) => {
      const setup = parseSetup(raw[provider])
      return setup ? [[provider, setup]] : []
    })
  )
}

export const savedSetupOf = ({ codeSuggestionSetups }: SuggestionChoice, provider: SuggestionProvider) =>
  codeSuggestionSetups[provider] ?? NO_SETUP

// What Rust gets as `address`: null for a fixed one and for Ollama's usual one.
export const addressFor = (provider: SuggestionProvider, address: string) =>
  PROVIDERS[provider].origin === null && address !== '' ? address : null

// Null while something it cannot do without is missing.
export const setupOf = (choice: SuggestionChoice): SuggestionSetup | null => {
  const provider = choice.codeSuggestionProvider
  if (provider === null) return null
  const { address, model, effort } = savedSetupOf(choice, provider)
  const needsAddress = PROVIDERS[provider].origin === null && provider !== 'ollama'
  if (model === '' || (needsAddress && address === '')) return null
  return { provider, address: addressFor(provider, address), model, effort: effort === '' ? null : effort }
}

export const isSetUp = (choice: SuggestionChoice, keys: ReadonlyArray<SuggestionKey> | null) => {
  const setup = setupOf(choice)
  if (!setup) return false
  return PROVIDERS[setup.provider].key !== 'needed' || (keys ?? []).some(({ provider }) => provider === setup.provider)
}

export const originFor = (provider: SuggestionProvider, address: string) => {
  const { origin } = PROVIDERS[provider]
  if (origin !== null) return origin
  return urlOf(address === '' && provider === 'ollama' ? OLLAMA_ADDRESS : address)?.origin ?? null
}

// Ollama passes these models on to its own servers, although it is asked on this computer.
const OLLAMA_CLOUD_MODEL = /[:-]cloud$/

// Null while there is no address to name.
export const destinationOf = (provider: SuggestionProvider, { address, model }: SavedSetup) => {
  const url = urlOf(originFor(provider, address) ?? '')
  if (!url) return null
  if (provider !== 'ollama' || !LOCAL_HOST.test(url.hostname)) return { isHere: false, host: url.host }
  return OLLAMA_CLOUD_MODEL.test(model) ? { isHere: false, host: 'ollama.com' } : { isHere: true, host: url.host }
}
