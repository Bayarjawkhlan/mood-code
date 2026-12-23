import { describe, expect, it, vi } from 'vitest'
import { readSettingsFile, settingsFileText } from './settings-file'
import { DEFAULT_SETTINGS } from './store'
import type { Settings } from './types'

vi.hoisted(() => vi.stubGlobal('document', { documentElement: {} }))
vi.mock('sonner', () => ({ toast: () => undefined }))

const settings = (patch: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...patch })

const file = (values: Record<string, unknown>) =>
  JSON.stringify({ kind: 'mood-code-settings', version: 1, settings: values })

const read = (text: string, current = DEFAULT_SETTINGS) => {
  const result = readSettingsFile(text, current)
  if (result.kind !== 'read') throw new Error(result.kind)
  return result
}

describe('settings file', () => {
  it('brings changed settings to another computer', () => {
    const mine = settings({
      timeFormat: '24h',
      keepAwake: true,
      editorFontSize: 16,
      notifyFinished: false,
      snoozePresets: [{ kind: 'after', minutes: 30 }],
      rowLayout: { ...DEFAULT_SETTINGS.rowLayout, sameHeight: true }
    })
    const result = read(settingsFileText(mine))
    expect(result.skipped).toEqual([])
    expect({ ...DEFAULT_SETTINGS, ...result.changes }).toEqual(mine)
  })

  it('leaves accounts, folders, device names and own themes out', () => {
    const text = settingsFileText(
      settings({
        defaultInstance: 'secret-account',
        commitInstance: 'secret-account',
        fallbackChain: [{ instanceId: 'secret-account', model: null }],
        worktreeLocation: '/Users/secret/trees',
        terminalShell: '/Users/secret/bin/fish',
        voiceMicrophone: 'secret’s iPhone',
        newThreadProject: 'secret-project',
        theme: 'user-secret',
        customFormatters: [{ id: 'secret' } as unknown as Settings['customFormatters'][number]],
        keepAwake: true
      })
    )
    expect(text).not.toContain('secret')
    expect(JSON.parse(text)).toMatchObject({ settings: { keepAwake: true } })
  })

  it.each(['', 'null', '[]', '{', '{"settings":{}}', '{"kind":"mood-code-settings","settings":[]}'])(
    'refuses %j',
    (text) => {
      expect(readSettingsFile(text, DEFAULT_SETTINGS)).toEqual({ kind: 'unreadable' })
    }
  )

  it('skips unknown, wrong and local values and keeps the rest', () => {
    const result = read(
      file({
        keepAwake: true,
        chatWidth: 'enormous',
        confirmTrash: 'yes',
        worktreeLocation: '/tmp',
        theme: 'user-gone',
        fromTheFuture: 1,
        constructor: 1
      })
    )
    expect(result.changes).toEqual({ keepAwake: true })
    expect(result.skipped).toEqual([
      'chatWidth',
      'confirmTrash',
      'worktreeLocation',
      'theme',
      'fromTheFuture',
      'constructor'
    ])
  })

  it('takes a default value back and repairs a number out of range', () => {
    const result = read(file({ keepAwake: false, autoSettleDays: 900 }), settings({ keepAwake: true }))
    expect(result.changes).toEqual({ keepAwake: false, autoSettleDays: 30 })
  })

  it('reports nothing to change for the settings in use', () => {
    const mine = settings({ keepAwake: true })
    expect(read(settingsFileText(mine), mine).fields).toEqual([])
  })

  it('does not leave the old agent’s account behind a new agent', () => {
    const result = read(
      file({ defaultAgent: 'codex' }),
      settings({ defaultInstance: 'claude-2', defaultModel: 'opus' })
    )
    expect(result.fields).toEqual(['defaultAgent'])
    expect(result.changes).toMatchObject({ defaultAgent: 'codex', defaultInstance: '', defaultModel: '' })
  })
})
