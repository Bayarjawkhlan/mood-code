import { expect, it, vi } from 'vitest'
import { ROW_PRESETS } from '@/features/sidebar/row-layout'
import { DEFAULT_SETTINGS } from './store'
import type { Settings, SettingsField } from './types'
import { settingValueText } from './value-text'

vi.hoisted(() => vi.stubGlobal('document', { documentElement: {} }))
vi.mock('sonner', () => ({ toast: () => undefined }))

const text = (field: SettingsField, patch: Partial<Settings> = {}) =>
  settingValueText({ ...DEFAULT_SETTINGS, ...patch }, field)

it('says what is in a list', () => {
  expect(text('snoozePresets', { snoozePresets: [{ kind: 'at', day: 'monday', time: '08:30' }] })).toBe('Monday 08:30')
  expect(text('hiddenTabs', { hiddenTabs: ['git', 'scripts'] })).toBe('Git, Scripts')
  expect(text('hiddenTabs')).toBe('None')
  expect(text('scmProviders', { scmProviders: ['github', 'gitlab'] })).toBe('GitHub, GitLab')
  expect(text('disabledFormatters', { disabledFormatters: ['ruff'] })).toBe('Ruff')
  expect(text('codeSuggestionProvider')).toBe('None')
  expect(text('codeSuggestionProvider', { codeSuggestionProvider: 'mistral' })).toBe('Mistral')
  const own = { address: 'https://host.dev/v1', model: 'qwen', effort: 'low' }
  expect(text('codeSuggestionSetups', { codeSuggestionSetups: { openaiCompatible: own } })).toBe(
    'Other (OpenAI-compatible): https://host.dev/v1 qwen low'
  )
  expect(text('sidebarItems')).toMatch(/^Inbox, Threads, .*; More: Memory, /)
  expect(text('hoverCardLines', { hoverCardLines: [{ id: 'branch', shown: true }] })).toBe('Branch')
})

it('tells any two row layouts apart', () => {
  const own = { ...ROW_PRESETS.one, middle: ['agent'], sameHeight: false } satisfies Settings['rowLayout']
  const layouts: Array<Settings['rowLayout']> = [
    { ...ROW_PRESETS.one, sameHeight: false },
    { ...ROW_PRESETS.one, sameHeight: true },
    own,
    { ...own, forms: { ...own.forms, agent: 'model' } },
    { ...own, bottom: ['project'] }
  ]
  expect(new Set(layouts.map((rowLayout) => text('rowLayout', { rowLayout }))).size).toBe(layouts.length)
})
