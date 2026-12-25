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

  it('brings the setup for AI suggestions along', () => {
    const mine = settings({
      codeSuggestionProvider: 'openaiCompatible',
      codeSuggestionSetups: {
        openaiCompatible: { address: 'https://api.groq.com/openai/v1', model: 'qwen', effort: 'low' }
      }
    })
    expect({ ...DEFAULT_SETTINGS, ...read(settingsFileText(mine)).changes }).toEqual(mine)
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
        voiceDictionary: [{ term: 'secret client', soundsLike: [] }],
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

  it('refuses a file from a newer version', () => {
    const text = JSON.stringify({ kind: 'mood-code-settings', version: 2, settings: { keepAwake: true } })
    expect(readSettingsFile(text, DEFAULT_SETTINGS)).toEqual({ kind: 'newer' })
  })

  it('never lets a file switch on the key that works in every app', () => {
    const own = { voiceAnywhere: true, voiceAnywhereKey: 'MetaRight' as const }
    expect(JSON.parse(settingsFileText(settings(own)))).toMatchObject({ settings: {} })
    expect(settingsFileText(settings(own))).not.toContain('voiceAnywhere')
    expect(read(file(own))).toMatchObject({ changes: {}, skipped: Object.keys(own) })
  })

  it('keeps the message style and branch prefix out of the file, but reads them from one', () => {
    const own = { commitStyleHint: 'Sign as Ada', worktreeBranchPrefix: 'ada/' }
    expect(JSON.parse(settingsFileText(settings(own)))).toMatchObject({ settings: {} })
    expect(settingsFileText(settings(own))).not.toMatch(/ada/i)
    expect(read(file(own)).changes).toEqual(own)
  })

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
    expect(result.fields).toEqual(['defaultAgent', 'defaultModel'])
    expect(result.changes).toEqual({ defaultAgent: 'codex', defaultInstance: '', defaultModel: '' })
  })

  it('keeps an effort the file names and the current one shares', () => {
    const mine = settings({ defaultModel: 'sonnet', defaultEffort: 'high' })
    const result = read(file({ defaultModel: 'opus', defaultEffort: 'high' }), mine)
    expect(result.changes).toEqual({ defaultModel: 'opus' })
    expect(result.fields).toEqual(['defaultModel'])
  })

  it('lists what goes back to its default because its model or agent changes', () => {
    const mine = settings({ defaultModel: 'sonnet', defaultEffort: 'high' })
    const result = read(file({ defaultModel: 'opus' }), mine)
    expect(result.changes).toEqual({ defaultModel: 'opus', defaultEffort: '' })
    expect(result.fields).toEqual(['defaultModel', 'defaultEffort'])
  })

  it('leaves a model alone that hangs on an agent the file names without changing it', () => {
    const mine = settings({ defaultModel: 'sonnet', defaultEffort: 'high', defaultInstance: 'claude-2' })
    expect(read(file({ defaultAgent: 'claude' }), mine).changes).toEqual({})
  })

  it.each([
    [{ defaultModel: 'opus' }, { defaultAgent: 'codex', defaultModel: 'gpt-5', defaultInstance: 'codex-2' }],
    [{ defaultEffort: 'high' }, { defaultAgent: 'codex', defaultModel: 'gpt-5' }],
    [
      { defaultModel: 'opus', defaultEffort: 'high' },
      { defaultModel: 'sonnet', defaultEffort: 'high' }
    ],
    [{ commitModel: 'opus' }, { commitAgent: 'codex', commitModel: 'gpt-5', commitInstance: 'codex-2' }],
    [{ titleModel: 'opus' }, { titleAgent: 'codex', titleModel: 'gpt-5', titleInstance: 'codex-2' }]
  ] satisfies Array<[Partial<Settings>, Partial<Settings>]>)(
    'brings the agent with its model and effort: %j over %j',
    (exported, other) => {
      const mine = settings(other)
      const result = read(settingsFileText(settings(exported)), mine)
      expect({ ...mine, ...result.changes }).toEqual(settings(exported))
    }
  )
})
