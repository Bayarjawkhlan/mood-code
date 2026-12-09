import { describe, expect, it } from 'vitest'
import { DEFAULT_PLUGINS, migrateFormatterState, parsePluginsSnapshot, withAdopted } from './store'

describe('migrateFormatterState', () => {
  it('turns declined formatter prompts into declined language plugins', () => {
    const migrated = migrateFormatterState({
      declined: { p1: ['gofmt', 'shfmt', 'unknownTool'], p2: ['prettier', 'prettier'], p3: ['nope'], p4: 'bad' }
    })
    expect(migrated.declined).toEqual({ p1: ['go', 'shell'], p2: ['typescript'] })
    expect(migrated.installed).toEqual(DEFAULT_PLUGINS.installed)
  })

  it('starts with the TypeScript plugin when there was no formatter state', () => {
    expect(migrateFormatterState(undefined)).toEqual(DEFAULT_PLUGINS)
    expect(migrateFormatterState(null)).toEqual(DEFAULT_PLUGINS)
  })
})

describe('withAdopted', () => {
  it('installs the plugin of each adopted download with that tool included', () => {
    const adopted = withAdopted(DEFAULT_PLUGINS, [
      { plugin: 'python', tool: 'ruff' },
      { plugin: 'typescript', tool: 'typescript-language-server' },
      { plugin: 'cpp', tool: 'clang-format' }
    ])
    expect(adopted.installed).toEqual({
      typescript: { tools: ['prettier', 'typescript-language-server'] },
      python: { tools: ['ruff'] },
      cpp: { tools: ['clang-format'] }
    })
    expect(withAdopted(DEFAULT_PLUGINS, [])).toBe(DEFAULT_PLUGINS)
  })
})

describe('parsePluginsSnapshot', () => {
  it('keeps valid plugins and drops malformed entries', () => {
    expect(
      parsePluginsSnapshot({
        installed: { go: { tools: ['gopls', 3] }, bad: 'x' },
        declined: { p1: ['go', 7], p2: [] }
      })
    ).toEqual({ installed: { go: { tools: ['gopls'] } }, declined: { p1: ['go'] } })
  })

  it('returns null for a missing slice, so the formatter state is migrated instead', () => {
    expect(parsePluginsSnapshot(undefined)).toBeNull()
    expect(parsePluginsSnapshot({ declined: {} })).toBeNull()
  })

  it('keeps an empty install list, so removing every plugin sticks', () => {
    expect(parsePluginsSnapshot({ installed: {}, declined: {} })).toEqual({ installed: {}, declined: {} })
  })
})
