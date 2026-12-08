import { describe, expect, it } from 'vitest'
import type { ModelChoice } from '@/features/models/types'
import type { CatalogModel, ProviderInstance } from '@/lib/ipc'
import { choiceFromPick, providerViews, validImages } from './new-thread'

const instance = (id: string, enabled = true) =>
  ({
    id,
    kind: 'claude',
    displayName: id,
    enabled,
    models: { favorites: [], order: [], hidden: [], custom: [] }
  }) as unknown as ProviderInstance

const base: ModelChoice = {
  instanceId: 'claude:default',
  model: 'opus',
  effort: null,
  fast: true,
  ultracode: true,
  access: 'supervised'
}

describe('choiceFromPick', () => {
  const instances = [instance('claude:default'), instance('claude:work'), instance('claude:off', false)]

  it('keeps fast and ultracode when only the effort changes', () => {
    expect(choiceFromPick(base, { providerId: 'claude:default', model: 'opus', effort: 'high' }, instances)).toEqual({
      ...base,
      effort: 'high'
    })
  })

  it('drops fast and ultracode for another model, keeping access', () => {
    expect(choiceFromPick(base, { providerId: 'claude:work', model: 'haiku', effort: null }, instances)).toEqual({
      ...base,
      instanceId: 'claude:work',
      model: 'haiku',
      fast: false,
      ultracode: false
    })
  })

  it('refuses a disabled or unknown account', () => {
    expect(choiceFromPick(base, { providerId: 'claude:off', model: null, effort: null }, instances)).toBeNull()
    expect(choiceFromPick(base, { providerId: 'codex:x', model: null, effort: null }, instances)).toBeNull()
  })
})

describe('providerViews', () => {
  it('lists enabled accounts with their models', () => {
    const opus = {
      id: 'opus',
      displayName: 'Opus',
      description: '',
      efforts: ['high'],
      defaultEffort: 'high',
      supportsFast: true
    } satisfies CatalogModel
    const views = providerViews([instance('claude:default'), instance('claude:off', false)], () => [opus])
    expect(views).toEqual([
      {
        id: 'claude:default',
        name: 'claude:default',
        agent: 'claude',
        models: [{ id: 'opus', name: 'Opus', efforts: ['high'], defaultEffort: 'high' }]
      }
    ])
  })
})

describe('validImages', () => {
  it('accepts only image media types with data', () => {
    expect(validImages([{ name: 'a.png', mediaType: 'image/png', dataBase64: 'AA==' }])).toBe(true)
    expect(validImages([{ name: 'a.txt', mediaType: 'text/plain', dataBase64: 'AA==' }])).toBe(false)
    expect(validImages([{ name: 'a.png', mediaType: 'image/png', dataBase64: '' }])).toBe(false)
  })
})
