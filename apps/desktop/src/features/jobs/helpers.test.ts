import '@/lib/page-stub'
import { describe, expect, it } from 'vitest'
import type { ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { aChoice } from './fixtures'
import { reviewersFor, signedOutReviewers } from './helpers'

const instance = (id: string, enabled = true) =>
  ({ id, kind: id.split(':')[0], enabled, displayName: id }) as unknown as ProviderInstance

const instances = [
  'ollama:default',
  'claude:default',
  'claude:work',
  'gemini:default',
  'codex:default',
  'opencode:default'
].map((id) => instance(id))

const order = (
  builderId: string | null,
  preferredId: string | null = null,
  known: { instances?: Array<ProviderInstance>; statuses?: Record<string, ProviderInstanceStatus> } = {}
) =>
  reviewersFor(
    { builderId, preferred: preferredId === null ? null : { ...aChoice(preferredId), model: 'picked' } },
    { instances, statuses: {}, ...known },
    ({ id }) => aChoice(id)
  ).map(({ instanceId, model }) => (model === null ? instanceId : `${instanceId} ${model}`))

describe('who reviews', () => {
  it('is another provider first, and never one that could write', () => {
    expect(order('claude:default')).toEqual(['codex:default', 'claude:work', 'claude:default', 'ollama:default'])
    expect(order('codex:default')).toEqual(['claude:default', 'claude:work', 'codex:default', 'ollama:default'])
    expect(order('gemini:default')).toEqual(['claude:default', 'claude:work', 'codex:default', 'ollama:default'])
  })

  it('is the recipe’s own pick when that one can be held to reading', () => {
    expect(order('claude:default', 'ollama:default')[0]).toBe('ollama:default picked')
    expect(order('claude:default', 'gemini:default')[0]).toBe('codex:default')
  })

  it('is nobody who is off or signed out', () => {
    const signedOut = { 'codex:default': { state: 'notSignedIn' } } as unknown as Record<string, ProviderInstanceStatus>
    expect(order('claude:default', null, { statuses: signedOut })).not.toContain('codex:default')
    expect(order('claude:default', null, { instances: [instance('codex:default', false)] })).toEqual([])
  })

  it('is always the account that built it when that one can be held to reading', () => {
    const notSignedIn = { state: 'notSignedIn' }
    const statuses = Object.fromEntries(instances.map(({ id }) => [id, notSignedIn])) as unknown as Record<
      string,
      ProviderInstanceStatus
    >
    expect(order('claude:work', null, { statuses })).toEqual(['claude:work'])
    expect(order('gemini:default', null, { statuses })).toEqual([])
    expect(signedOutReviewers({ instances, statuses })).toEqual([
      'ollama:default',
      'claude:default',
      'claude:work',
      'codex:default'
    ])
  })
})
