import { describe, expect, it } from 'vitest'
import { migrateFallbackChain, moveFallbackEntry, parseFallbackChain } from './fallback-chain'

describe('migrateFallbackChain', () => {
  it('turns a version 6 fallback model into a one-entry chain and keeps every other setting', () => {
    const migrated = migrateFallbackChain(
      { fallbackInstance: 'claude:/Users/me/.claude-work', fallbackModel: 'opus', theme: 'x' },
      6
    )
    expect(migrated).toEqual({
      theme: 'x',
      fallbackChain: [{ instanceId: 'claude:/Users/me/.claude-work', model: 'opus' }]
    })
  })

  it('keeps the CLI default model as null', () => {
    expect(migrateFallbackChain({ fallbackInstance: 'codex:default', fallbackModel: '' }, 6)).toEqual({
      fallbackChain: [{ instanceId: 'codex:default', model: null }]
    })
  })

  it('gives an empty chain when no fallback was set', () => {
    expect(migrateFallbackChain({ fallbackInstance: '', fallbackModel: '', access: 'auto' }, 6)).toEqual({
      access: 'auto',
      fallbackChain: []
    })
    expect(migrateFallbackChain({}, 3)).toEqual({ fallbackChain: [] })
  })

  it('leaves version 7 states alone', () => {
    const settings = { fallbackChain: [{ instanceId: 'a', model: null }] }
    expect(migrateFallbackChain(settings, 7)).toBe(settings)
  })

  it('passes through settings that are not an object', () => {
    expect(migrateFallbackChain(undefined, 6)).toBeUndefined()
  })
})

describe('parseFallbackChain', () => {
  it('drops invalid and repeated entries and empty models', () => {
    expect(
      parseFallbackChain([
        { instanceId: 'a', model: 'm' },
        { instanceId: 'a', model: 'other' },
        { instanceId: '' },
        'b',
        { instanceId: 'b', model: '' },
        { instanceId: 'c', model: 4 }
      ])
    ).toEqual([
      { instanceId: 'a', model: 'm' },
      { instanceId: 'b', model: null },
      { instanceId: 'c', model: null }
    ])
    expect(parseFallbackChain('nope')).toEqual([])
  })
})

describe('moveFallbackEntry', () => {
  const chain = [
    { instanceId: 'a', model: null },
    { instanceId: 'b', model: null },
    { instanceId: 'c', model: null }
  ]
  it('moves an entry up or down and stops at the ends', () => {
    expect(moveFallbackEntry(chain, 'c', -1).map((entry) => entry.instanceId)).toEqual(['a', 'c', 'b'])
    expect(moveFallbackEntry(chain, 'a', 1).map((entry) => entry.instanceId)).toEqual(['b', 'a', 'c'])
    expect(moveFallbackEntry(chain, 'a', -1)).toEqual(chain)
    expect(moveFallbackEntry(chain, 'z', 1)).toEqual(chain)
  })
})
