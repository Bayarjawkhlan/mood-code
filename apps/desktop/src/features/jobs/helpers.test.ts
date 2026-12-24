import '@/lib/page-stub'
import { describe, expect, it } from 'vitest'
import type { ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { aChoice } from './fixtures'
import { noReviewer, reviewersFor } from './helpers'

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

type Known = { instances?: Array<ProviderInstance>; statuses?: Record<string, ProviderInstanceStatus> }

const signedOut = (...ids: Array<string>) =>
  Object.fromEntries(ids.map((id) => [id, { state: 'notSignedIn' }])) as unknown as Record<
    string,
    ProviderInstanceStatus
  >

const who = (builderId: string | null, pickedId: string | null) => ({
  builder: builderId === null ? null : { ...aChoice(builderId), model: 'built' },
  picked: pickedId === null ? null : { ...aChoice(pickedId), model: 'picked' }
})

const order = (builderId: string | null, pickedId: string | null = null, known: Known = {}) =>
  reviewersFor(who(builderId, pickedId), { instances, statuses: {}, ...known }).map(
    ({ instanceId, model }) => `${instanceId} ${model}`
  )

const why = (builderId: string | null, pickedId: string | null = null, known: Known = {}) =>
  noReviewer(who(builderId, pickedId), { instances, statuses: {}, ...known })

describe('who reviews', () => {
  it('is the account and the model that built it, and no other one is tried', () => {
    expect(order('claude:default')).toEqual(['claude:default built'])
    expect(order('claude:work')).toEqual(['claude:work built'])
    expect(order('gemini:default')).toEqual([])
    expect(order(null)).toEqual([])
  })

  it('is the user’s pick first, when that one can be held to reading', () => {
    expect(order('claude:default', 'codex:default')).toEqual(['codex:default picked', 'claude:default built'])
    expect(order('claude:default', 'claude:default')).toEqual(['claude:default picked'])
    expect(order('claude:default', 'gemini:default')).toEqual(['claude:default built'])
  })

  it('is nobody who is off or signed out, but the builder’s account has just worked', () => {
    const statuses = signedOut('codex:default', 'claude:work')
    expect(order('claude:work', 'codex:default', { statuses })).toEqual(['claude:work built'])
    expect(order('claude:default', null, { instances: [instance('claude:default', false)] })).toEqual([])
  })

  it('says why nobody can', () => {
    expect(why('gemini:default')).toEqual({ kind: 'noReviewer', why: 'canWrite', by: 'gemini:default' })
    expect(why('gemini:default', 'codex:default', { statuses: signedOut('codex:default') })).toEqual({
      kind: 'noReviewer',
      why: 'signedOut',
      by: 'codex:default'
    })
    expect(why('claude:default', null, { instances: [] })).toEqual({ kind: 'noReviewer', why: 'gone', by: '' })
  })
})
