import { describe, expect, it, vi } from 'vitest'
import { NOT_SETTINGS, changedFields, changedGroups, completePatch, defaultsOf, isChanged } from './changed'
import { OTHER_ROWS, SETTINGS_SECTIONS } from './constants'
import { DEFAULT_SETTINGS } from './store'
import type { Settings } from './types'
import { rowsOf } from './utils'

vi.hoisted(() => vi.stubGlobal('document', { documentElement: {} }))
vi.mock('sonner', () => ({ toast: () => undefined }))

const settings = (patch: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...patch })

describe('changed settings', () => {
  it('lists every setting once, or names it as not one', () => {
    const listed = [...SETTINGS_SECTIONS.flatMap(rowsOf), ...OTHER_ROWS].map((row) => row.field)
    expect(new Set(listed).size).toBe(listed.length)
    expect([...listed, ...NOT_SETTINGS].toSorted()).toEqual(Object.keys(DEFAULT_SETTINGS).toSorted())
  })

  it('finds nothing in the defaults, also when lists were read from a file', () => {
    expect(changedFields(DEFAULT_SETTINGS)).toEqual([])
    expect(changedFields(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings)).toEqual([])
  })

  it('groups what differs by section, other pages last', () => {
    const groups = changedGroups(settings({ hiddenTabs: ['git'], keepAwake: true, chatWidth: 'wide' }))
    expect(groups.map((group) => [group.section?.id ?? null, group.rows.map((row) => row.field)])).toEqual([
      ['general', ['keepAwake']],
      ['appearance', ['chatWidth']],
      [null, ['hiddenTabs']]
    ])
  })

  it('keeps a row listed after its reset', () => {
    expect(changedGroups(DEFAULT_SETTINGS, ['keepAwake'])).toHaveLength(1)
  })

  it('leaves out accounts and own themes', () => {
    expect(changedFields(settings({ commitInstance: '', skippedUpdateVersion: '9.9.9' }))).toEqual([])
  })

  it('marks the agent when only its account differs, and resets both with the model', () => {
    const changed = settings({ defaultInstance: 'claude-2', defaultModel: 'opus' })
    expect(isChanged(changed, 'defaultAgent')).toBe(true)
    expect(defaultsOf(['defaultAgent'])).toEqual({
      defaultAgent: 'claude',
      defaultInstance: '',
      defaultModel: '',
      defaultEffort: ''
    })
  })

  it('drops the old agent’s model when a patch changes the agent alone', () => {
    const mine = settings({ defaultModel: 'opus' })
    expect(completePatch(mine, { defaultAgent: 'codex' }).defaultModel).toBe('')
    expect(completePatch(mine, { defaultAgent: 'codex', defaultModel: 'gpt-6' }).defaultModel).toBe('gpt-6')
    expect(completePatch(mine, { keepAwake: true })).toEqual({ keepAwake: true })
  })
})
