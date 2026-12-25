import { describe, expect, it } from 'vitest'
import type { SuggestionProvider } from '@/lib/ipc'
import { destinationOf, isSetUp, parseSuggestionProvider, parseSuggestionSetups, readAddress, setupOf } from './setup'
import type { SavedSetup } from './types'

const saved = (patch: Partial<SavedSetup> = {}): SavedSetup => ({ address: '', model: 'm', effort: '', ...patch })

const choice = (provider: SuggestionProvider | null, patch: Partial<SavedSetup> = {}) => ({
  codeSuggestionProvider: provider,
  codeSuggestionSetups: provider === null ? {} : { [provider]: saved(patch) }
})

describe('readAddress', () => {
  it.each([
    [' https://api.groq.com/openai/v1/ ', 'https://api.groq.com/openai/v1'],
    ['https://proxy.dev/v1?key=secret#secret', 'https://proxy.dev/v1'],
    ['http://localhost:1234/v1', 'http://localhost:1234/v1'],
    ['http://127.0.0.1:11434', 'http://127.0.0.1:11434'],
    ['http://[::1]:8080', 'http://[::1]:8080']
  ])('takes %j', (text, address) => {
    expect(readAddress(text)).toEqual({ type: 'address', address })
  })

  it.each([
    ['api.groq.com/v1', 'notWeb'],
    ['file:///etc/passwd', 'notWeb'],
    ['https://me:secret@host.dev', 'hasPassword'],
    ['http://192.168.1.4:8000', 'unprotected'],
    ['http://localhost.evil.example', 'unprotected']
  ])('refuses %j', (text, why) => {
    expect(readAddress(text)).toEqual({ type: 'refused', why })
  })

  it('takes nothing as no address', () => {
    expect(readAddress('  ')).toEqual({ type: 'empty' })
  })
})

it('reads damaged settings as nothing set up', () => {
  expect(parseSuggestionProvider('copilot')).toBeNull()
  expect(parseSuggestionProvider({})).toBeNull()
  expect(parseSuggestionSetups([1])).toEqual({})
  expect(
    parseSuggestionSetups({
      openai: { address: 5, model: ' gpt ', effort: null, key: 'secret' },
      openaiCompatible: { address: 'https://me:secret@host.dev', model: 'x', effort: 'low' },
      mistral: 'x',
      other: { model: 'y' }
    })
  ).toEqual({
    openai: { address: '', model: 'gpt', effort: '' },
    openaiCompatible: { address: '', model: 'x', effort: 'low' }
  })
})

describe('setupOf', () => {
  it('needs a provider, a model and the address of an own one', () => {
    expect(setupOf(choice(null))).toBeNull()
    expect(setupOf(choice('openai', { model: '' }))).toBeNull()
    expect(setupOf(choice('openaiCompatible'))).toBeNull()
    expect(setupOf(choice('ollama'))).toEqual({ provider: 'ollama', address: null, model: 'm', effort: null })
  })

  it('sends an address only where it counts, and the effort as it is written', () => {
    expect(setupOf(choice('mistral', { address: 'https://else.dev', effort: 'high' }))).toEqual({
      provider: 'mistral',
      address: null,
      model: 'm',
      effort: 'high'
    })
    expect(setupOf(choice('anthropicCompatible', { address: 'https://own.dev' }))?.address).toBe('https://own.dev')
  })
})

it('counts as set up only with the key a provider needs', () => {
  const keys = [{ provider: 'openai', origin: 'https://api.openai.com' }] as const
  expect(isSetUp(choice('openai'), null)).toBe(false)
  expect(isSetUp(choice('openai'), keys)).toBe(true)
  expect(isSetUp(choice('anthropic'), keys)).toBe(false)
  expect(isSetUp(choice('ollama'), null)).toBe(true)
  expect(isSetUp(choice('openaiCompatible', { address: 'http://localhost:1234/v1' }), [])).toBe(true)
})

it('says where the code goes', () => {
  expect(destinationOf('openai', saved())).toEqual({ isHere: false, host: 'api.openai.com' })
  expect(destinationOf('ollama', saved())).toMatchObject({ isHere: true })
  expect(destinationOf('ollama', saved({ address: 'https://box.lan' }))).toEqual({ isHere: false, host: 'box.lan' })
  expect(destinationOf('ollama', saved({ model: 'qwen3-coder:480b-cloud' }))).toMatchObject({ host: 'ollama.com' })
  expect(destinationOf('openaiCompatible', saved())).toBeNull()
})
