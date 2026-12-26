import { describe, expect, it } from 'vitest'
import type { AccountModelChange } from '@mood-code/protocol'
import '@/lib/test-page'
import { modelEntries } from '@/features/models/utils'
import type { Catalog, ModelPrefs } from '@/lib/ipc'
import { changedPrefs } from './account-models'

const model = (id: string) => ({
  id,
  displayName: id,
  description: '',
  efforts: [],
  defaultEffort: null,
  supportsFast: false
})

const catalog = { models: [model('a'), model('b')] } as unknown as Catalog
const prefs: ModelPrefs = { favorites: ['a'], hidden: [], order: [], custom: [{ id: 'mine', displayName: '' }] }

const change = (id: string, to: AccountModelChange) => {
  const entries = modelEntries(prefs, catalog)
  const entry = entries.find((candidate) => candidate.model.id === id)
  if (!entry) throw new Error('no entry')
  return changedPrefs(prefs, entries, entry, to)
}

describe('changedPrefs', () => {
  it('sets a state instead of turning it over, so a repeated command changes nothing', () => {
    expect(change('a', { type: 'favorite', favorite: true })).toBe(prefs)
    expect(change('a', { type: 'favorite', favorite: false }).favorites).toEqual([])
    expect(change('b', { type: 'hidden', hidden: true }).hidden).toEqual(['b'])
    expect(change('b', { type: 'hidden', hidden: false })).toBe(prefs)
  })

  it('moves a model by one and stops at the ends', () => {
    expect(change('mine', { type: 'moveUp' }).order).toEqual(['a', 'mine', 'b'])
    expect(change('a', { type: 'moveUp' })).toBe(prefs)
    expect(change('mine', { type: 'moveDown' })).toBe(prefs)
  })
})
