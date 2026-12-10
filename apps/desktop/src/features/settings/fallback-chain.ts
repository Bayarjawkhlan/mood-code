import type { FallbackEntry } from './types'

// State version 7 replaced the single fallback model with the fallback chain (spec 0069).
const FALLBACK_CHAIN_VERSION = 7

export const MAX_FALLBACK_ENTRIES = 8

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const parseFallbackChain = (raw: unknown): Array<FallbackEntry> => {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const chain: Array<FallbackEntry> = []
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.instanceId !== 'string' || entry.instanceId === '') continue
    if (seen.has(entry.instanceId)) continue
    seen.add(entry.instanceId)
    const model = typeof entry.model === 'string' && entry.model !== '' ? entry.model : null
    chain.push({ instanceId: entry.instanceId, model })
  }
  return chain.slice(0, MAX_FALLBACK_ENTRIES)
}

export const migrateFallbackChain = (settings: unknown, version: number): unknown => {
  if (version >= FALLBACK_CHAIN_VERSION || !isRecord(settings)) return settings
  const { fallbackInstance, fallbackModel, ...rest } = settings
  const hasFallback = typeof fallbackInstance === 'string' && fallbackInstance !== ''
  const model = typeof fallbackModel === 'string' && fallbackModel !== '' ? fallbackModel : null
  return { ...rest, fallbackChain: hasFallback ? [{ instanceId: fallbackInstance, model }] : [] }
}

export const moveFallbackEntry = (chain: ReadonlyArray<FallbackEntry>, instanceId: string, by: -1 | 1) => {
  const index = chain.findIndex((entry) => entry.instanceId === instanceId)
  const target = index + by
  if (index === -1 || target < 0 || target >= chain.length) return [...chain]
  const next = [...chain]
  const [moved] = next.splice(index, 1)
  if (moved) next.splice(target, 0, moved)
  return next
}
