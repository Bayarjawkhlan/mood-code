import '@/lib/test-page'
import { describe, expect, it } from 'vitest'
import type { ModelPick } from '@mood-code/protocol'
import type { ModelChoice } from '@/features/models/types'
import type { Access, CatalogModel, ProviderInstance } from '@/lib/ipc'
import { movableInstances, nextChoice } from './choice-views'

const instance = (id: string, kind: ProviderInstance['kind'], enabled = true) =>
  ({ id, kind, enabled, displayName: id }) as ProviderInstance

const model = (id: string, efforts: Array<string>, supportsFast = false): CatalogModel => ({
  id,
  displayName: id,
  description: '',
  efforts,
  defaultEffort: null,
  supportsFast
})

const models = [model('opus', ['low', 'high'], true), model('haiku', [])]

const current: ModelChoice = {
  instanceId: 'work',
  model: 'opus',
  effort: 'high',
  fast: true,
  ultracode: true,
  access: 'supervised'
}

const change = (request: { model?: ModelPick; access?: Access }, canChangeAccess = true) =>
  nextChoice(current, request, {
    agent: 'claude',
    instances: [instance('work', 'claude'), instance('home', 'claude')],
    modelsOf: () => models,
    catalogOf: () => undefined,
    canChangeAccess
  })

const pick = (providerId: string, id: string | null, effort: string | null = null) => ({
  model: { providerId, model: id, effort }
})

describe('nextChoice', () => {
  it('changes the model as the desktop picker does and keeps the access level', () => {
    expect(change(pick('home', 'opus', 'low'))).toEqual({
      ok: true,
      choice: { ...current, instanceId: 'home', effort: 'low' }
    })
    expect(change(pick('work', 'haiku'))).toEqual({
      ok: true,
      choice: { ...current, model: 'haiku', effort: null, fast: false }
    })
  })

  it('goes back to the default model without an effort', () => {
    expect(change(pick('work', null))).toMatchObject({ ok: true, choice: { model: null, effort: null, fast: false } })
    expect(change(pick('work', null, 'high'))).toMatchObject({ ok: false, code: 'badRequest' })
  })

  it('refuses models, efforts and accounts the thread does not have', () => {
    expect(change(pick('work', 'gpt'))).toMatchObject({ ok: false, code: 'badRequest' })
    expect(change(pick('work', 'haiku', 'high'))).toMatchObject({ ok: false, code: 'badRequest' })
    expect(change(pick('codex', 'opus'))).toMatchObject({ ok: false, code: 'invalidState' })
  })

  it('changes only the access level, never on a thread that can only read', () => {
    expect(change({ access: 'full' })).toEqual({ ok: true, choice: { ...current, access: 'full' } })
    expect(change({ access: 'full' }, false)).toMatchObject({ ok: false, code: 'invalidState' })
    expect(change({ access: 'root' as Access })).toMatchObject({ ok: false, code: 'badRequest' })
    expect(change({})).toMatchObject({ ok: false, code: 'badRequest' })
  })
})

describe('movableInstances', () => {
  const all = [
    instance('work', 'claude'),
    instance('home', 'claude'),
    instance('off', 'claude', false),
    instance('codex', 'codex')
  ]
  const ids = (canMove: boolean) =>
    movableInstances(all, { agent: 'claude', instanceId: 'work' }, canMove).map(({ id }) => id)

  it('lists other accounts of the same agent only when its session can move', () => {
    expect(ids(true)).toEqual(['work', 'home'])
    expect(ids(false)).toEqual(['work'])
  })
})
