import { msg } from '@lingui/core/macro'
import type { Label } from '@/lib/i18n'
import type { SuggestionProvider } from '@/lib/ipc'

export const PAUSE_MS = 350

export const SLOW_MS = 2000

export const REST_MS = 60_000

export const BEFORE_MAX = 6000

export const AFTER_MAX = 2000

export const OLLAMA_ADDRESS = 'http://127.0.0.1:11434'

export const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'max']

type ProviderInfo = {
  name: Label
  // Null for a provider whose address the person enters. The fixed ones mirror `code_suggestions/address.rs`.
  origin: string | null
  key: 'needed' | 'optional' | 'none'
  addressExample: string | null
}

export const PROVIDERS: Record<SuggestionProvider, ProviderInfo> = {
  openai: { name: 'OpenAI', origin: 'https://api.openai.com', key: 'needed', addressExample: null },
  anthropic: { name: 'Anthropic', origin: 'https://api.anthropic.com', key: 'needed', addressExample: null },
  openrouter: { name: 'OpenRouter', origin: 'https://openrouter.ai', key: 'needed', addressExample: null },
  mistral: { name: 'Mistral', origin: 'https://api.mistral.ai', key: 'needed', addressExample: null },
  ollama: { name: 'Ollama', origin: null, key: 'none', addressExample: OLLAMA_ADDRESS },
  openaiCompatible: {
    name: msg`Other (OpenAI-compatible)`,
    origin: null,
    key: 'optional',
    addressExample: 'https://api.example.com/v1'
  },
  anthropicCompatible: {
    name: msg`Other (Anthropic-compatible)`,
    origin: null,
    key: 'optional',
    addressExample: 'https://api.example.com'
  }
}

export const PROVIDER_IDS = Object.keys(PROVIDERS) as Array<SuggestionProvider>
