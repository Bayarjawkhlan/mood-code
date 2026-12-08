import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

type Price = { input: number; output: number; cacheWrite: number; cacheWrite1h: number; cacheRead: number }
type Entry = Price & { above?: Price & { tokens: number } }
type LiteLlmModel = Record<string, unknown>

const SOURCE_URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json'
const PROVIDERS = new Set(['anthropic', 'openai', 'gemini', 'minimax'])
const NAMES = /^(claude-|gpt-|o\d|codex|gemini-|minimax-)/
const VARIANTS =
  /preview|exp|tts|audio|realtime|search|image|live|native|computer|robotics|learnlm|gemma|latest|healthcare|law|cyber|deep-research|transcribe|instruct|chat$/

// Anthropic's own list prices (Claude API reference, 2026-11-03); they win over LiteLLM's.
const CLAUDE: Record<string, Entry> = {
  'claude-fable-5-2': { input: 8, output: 40, cacheWrite: 10, cacheWrite1h: 16, cacheRead: 0.2 },
  'claude-fable-5-1': { input: 10, output: 50, cacheWrite: 12.5, cacheWrite1h: 20, cacheRead: 0.25 },
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheWrite1h: 8, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheWrite1h: 4, cacheRead: 0.1 },
  'claude-haiku-5-5': {
    input: 0.1,
    output: 0.5,
    cacheWrite: 0.125,
    cacheWrite1h: 0.2,
    cacheRead: 0.01,
    above: { tokens: 100_000, input: 0.5, output: 2.5, cacheWrite: 0.625, cacheWrite1h: 1, cacheRead: 0.05 }
  },
  // Retired and gone from LiteLLM, but still in older logs.
  'claude-opus-4-1': { input: 15, output: 75, cacheWrite: 18.75, cacheWrite1h: 30, cacheRead: 1.5 },
  'claude-opus-4': { input: 15, output: 75, cacheWrite: 18.75, cacheWrite1h: 30, cacheRead: 1.5 },
  'claude-sonnet-4': {
    input: 3,
    output: 15,
    cacheWrite: 3.75,
    cacheWrite1h: 6,
    cacheRead: 0.3,
    above: { tokens: 200_000, input: 6, output: 22.5, cacheWrite: 7.5, cacheWrite1h: 12, cacheRead: 0.6 }
  },
  'claude-3-7-sonnet': { input: 3, output: 15, cacheWrite: 3.75, cacheWrite1h: 6, cacheRead: 0.3 },
  'claude-3-5-haiku': { input: 0.8, output: 4, cacheWrite: 1, cacheWrite1h: 1.6, cacheRead: 0.08 }
}

const root = dirname(fileURLToPath(import.meta.url))
const output = join(root, '../../src-tauri/src/providers/usage/prices.json')

// Must match `normalize` in src-tauri/src/providers/usage/prices.rs.
const normalize = (model: string) =>
  (model.toLowerCase().split('/').pop() ?? '').replace(/@.*$/, '').replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, '')

const perMillion = (value: unknown) => (typeof value === 'number' ? Math.round(value * 1e6 * 1e6) / 1e6 : null)

const priceAt = (model: LiteLlmModel, suffix: string): Price | null => {
  const input = perMillion(model[`input_cost_per_token${suffix}`])
  const out = perMillion(model[`output_cost_per_token${suffix}`])
  if (input === null || out === null) return null
  const cacheWrite = perMillion(model[`cache_creation_input_token_cost${suffix}`]) ?? input
  const cacheWrite1h =
    perMillion(
      model[suffix ? `cache_creation_input_token_cost_above_1hr${suffix}` : 'cache_creation_input_token_cost_above_1hr']
    ) ?? cacheWrite
  const cacheRead = perMillion(model[`cache_read_input_token_cost${suffix}`]) ?? input
  return { input, output: out, cacheWrite, cacheWrite1h, cacheRead }
}

const entryOf = (model: LiteLlmModel): Entry | null => {
  const base = priceAt(model, '')
  if (!base) return null
  const tiers = Object.keys(model)
    .map((key) => /^input_cost_per_token_above_(\d+)k_tokens$/.exec(key)?.[1])
    .filter((value) => value !== undefined)
    .map(Number)
    .sort((a, b) => a - b)
  const threshold = tiers[0]
  if (threshold === undefined) return base
  const above = priceAt(model, `_above_${threshold}k_tokens`)
  return above ? { ...base, above: { tokens: threshold * 1000, ...above } } : base
}

const load = async (): Promise<Record<string, LiteLlmModel>> => {
  const path = process.argv[2]
  if (path) return JSON.parse(readFileSync(path, 'utf8')) as Record<string, LiteLlmModel>
  const response = await fetch(SOURCE_URL)
  if (!response.ok) throw new Error(`Could not fetch ${SOURCE_URL}: ${response.status}`)
  return (await response.json()) as Record<string, LiteLlmModel>
}

const source = await load()
const models: Record<string, Entry> = {}
// Undated keys first, so `claude-sonnet-4-5` beats `claude-sonnet-4-5-20250929` for the shared name.
const keys = Object.keys(source).sort(
  (a, b) => Number(/\d{8}|\d{4}-\d{2}-\d{2}/.test(a)) - Number(/\d{8}|\d{4}-\d{2}-\d{2}/.test(b))
)
for (const key of keys) {
  const model = source[key]
  if (!model || !PROVIDERS.has(String(model.litellm_provider))) continue
  if (model.mode !== 'chat' && model.mode !== 'responses') continue
  const name = normalize(key)
  if (!NAMES.test(name) || VARIANTS.test(name) || name in models) continue
  const entry = entryOf(model)
  if (entry) models[name] = entry
}
Object.assign(models, CLAUDE)

const sorted = Object.fromEntries(Object.entries(models).sort(([a], [b]) => a.localeCompare(b)))
writeFileSync(
  output,
  JSON.stringify(
    {
      source: `Generated by apps/desktop/scripts/prices/generate.ts from LiteLLM's ${SOURCE_URL} (MIT, Copyright (c) 2023 Berri AI; see scripts/prices/source/litellm/LICENSE.txt). Run \`pnpm --filter @mood-code/desktop prices\`; do not edit. USD per million tokens.`,
      models: sorted
    },
    null,
    2
  ) + '\n'
)
console.log(`Wrote ${Object.keys(sorted).length} models to ${output}`)
