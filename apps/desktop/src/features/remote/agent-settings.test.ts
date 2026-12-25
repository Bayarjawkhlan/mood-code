import { describe, expect, it } from 'vitest'
import type { SettingChange } from '@mood-code/protocol'
import '@/lib/test-page'
import { DEFAULT_SETTINGS } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import type { ProviderInstance } from '@/lib/ipc'
import { PHONE_NUMBERS, PHONE_PICKS, accountsOf, agentPatch, agentSettingsView } from './agent-settings'
import type { AgentChange, SettingsContext } from './agent-settings'
import { PHONE_TOGGLES } from './settings'

const instance = (id: string, kind: ProviderInstance['kind'], enabled = true) =>
  ({ id, kind, displayName: id, enabled, configDir: null, binaryPath: '/opt/bin/x' }) as unknown as ProviderInstance

const instances = [
  instance('claude:default', 'claude'),
  instance('codex:default', 'codex'),
  instance('claude:old', 'claude', false),
  instance('gemini:default', 'gemini')
]

const context = (patch: Partial<Settings> = {}): SettingsContext => ({
  settings: { ...DEFAULT_SETTINGS, ...patch },
  instances,
  modelIdsOf: ({ kind }) => (kind === 'claude' ? ['opus', 'haiku'] : ['gpt-6']),
  now: new Date(2026, 11, 25, 12, 0)
})

const change = (raw: unknown) => raw as AgentChange
const isTaken = (raw: unknown, patch?: Partial<Settings>) => agentPatch(change(raw), context(patch)).ok

describe('the allow-list', () => {
  // A new key fails here on purpose: check that it is no path, command, free text, token or environment variable.
  it('is exactly these keys', () => {
    expect([...PHONE_TOGGLES]).toEqual([
      'commitAskDefaultBranch',
      'commitEditFirst',
      'prDraft',
      'prUseTemplate',
      'prFillWithAgent',
      'prOpenInBrowser',
      'keepMainUpToDate',
      'worktreeFromRemote',
      'worktreeDeleteWithThread',
      'worktreeDeleteMerged',
      'worktreeDeleteInactive',
      'snoozeUntilLimitReset',
      'autoSettle',
      'autoSettleKeepUnread',
      'autoSettleKeepOpenPr',
      'settleMerged',
      'settleScheduleRuns',
      'suggestPrompts',
      'threadTitles',
      'keepAwake',
      'subThreadsOtherProviders',
      'subThreadsAutoClose',
      'coordinatorsApprove',
      'agentsUseSimulators',
      'resumeAfterLimit',
      'autoCheckUpdates'
    ])
    expect(Object.keys(PHONE_NUMBERS)).toEqual([
      'autoSettleDays',
      'worktreeInactiveDays',
      'worktreeSettledDays',
      'subThreadsMax',
      'subThreadDepth'
    ])
    expect(Object.keys(PHONE_PICKS)).toEqual(['mergeWith', 'worktreeWhenSettled', 'agentCredits'])
  })

  it('shows no path, command or free text', () => {
    const secret = { worktreeLocation: '/secret', commitStyleHint: 'secret', terminalShell: '/secret/sh' }
    const view = JSON.stringify(agentSettingsView({ ...DEFAULT_SETTINGS, ...secret }, instances))
    expect(view).not.toMatch(/secret|\/opt/)
  })

  it('refuses a key it does not have, whatever the kind says', () => {
    for (const key of ['terminalFontSize', 'worktreeLocation', '__proto__', 'constructor', 'toString', '']) {
      expect(isTaken({ setting: 'number', key, value: 5 })).toBe(false)
      expect(isTaken({ setting: 'pick', key, value: 'keep' })).toBe(false)
    }
    expect(isTaken({ setting: 'helper', role: 'toString', providerId: null, model: null })).toBe(false)
  })

  it('takes a number in its range only', () => {
    for (const [key, { min, max }] of Object.entries(PHONE_NUMBERS)) {
      expect(agentPatch(change({ setting: 'number', key, value: max }), context())).toEqual({
        ok: true,
        patch: { [key]: max }
      })
      expect(isTaken({ setting: 'number', key, value: min })).toBe(true)
      for (const value of [min - 1, max + 1, min + 0.5, Number.NaN, String(min), null]) {
        expect(isTaken({ setting: 'number', key, value })).toBe(false)
      }
    }
  })

  it('takes a choice from its options only', () => {
    for (const [key, options] of Object.entries(PHONE_PICKS)) {
      for (const { id } of options) {
        expect(agentPatch(change({ setting: 'pick', key, value: id }), context())).toEqual({
          ok: true,
          patch: { [key]: id }
        })
      }
      for (const value of ['', 'nope', true, null]) expect(isTaken({ setting: 'pick', key, value })).toBe(false)
    }
  })
})

describe('the fallback chain', () => {
  const step = (providerId: string, model: string | null = null) => ({ providerId, model })
  const chain = (...steps: Array<unknown>) => ({ setting: 'fallbackChain', steps })

  it('takes a new order with models of the accounts', () => {
    expect(agentPatch(change(chain(step('codex:default', 'gpt-6'), step('claude:default'))), context())).toEqual({
      ok: true,
      patch: {
        fallbackChain: [
          { instanceId: 'codex:default', model: 'gpt-6' },
          { instanceId: 'claude:default', model: null }
        ]
      }
    })
    expect(isTaken(chain())).toBe(true)
  })

  it('refuses a repeated, unknown or switched off account and a model of another one', () => {
    expect(isTaken(chain(step('codex:default'), step('codex:default')))).toBe(false)
    expect(isTaken(chain(step('nope')))).toBe(false)
    expect(isTaken(chain(step('claude:old')))).toBe(false)
    expect(isTaken(chain(step('codex:default', 'opus')))).toBe(false)
    expect(isTaken(chain(...Array.from({ length: 9 }, (_, at) => step(`a${at}`))))).toBe(false)
  })

  it('keeps a step whose account or model is gone until it is taken out', () => {
    const fallbackChain = [
      { instanceId: 'claude:old', model: 'gone' },
      { instanceId: 'removed', model: 'gone' }
    ]
    expect(isTaken(chain(step('removed', 'gone'), step('claude:old', 'gone')), { fallbackChain })).toBe(true)
    expect(isTaken(chain(step('removed', 'other')), { fallbackChain })).toBe(false)
  })
})

describe('a list that both sides change', () => {
  const steps = [{ providerId: 'claude:default', model: null }]
  const stored = { fallbackChain: [{ instanceId: 'codex:default', model: 'gpt-6' }] }
  const stale = { ok: false, code: 'invalidState' }

  it('takes a chain only while the one the phone saw is stored', () => {
    const chain = (seen?: unknown) => agentPatch(change({ setting: 'fallbackChain', steps, seen }), context(stored))
    expect(chain([{ providerId: 'codex:default', model: 'gpt-6' }]).ok).toBe(true)
    expect(chain().ok).toBe(true)
    expect(chain([])).toMatchObject(stale)
    expect(chain([{ providerId: 'codex:default', model: null }])).toMatchObject(stale)
  })

  it('takes snooze options only while the ones the phone saw are stored', () => {
    const snoozePresets: Settings['snoozePresets'] = [
      { kind: 'after', minutes: 60 },
      { kind: 'at', day: 'tomorrow', time: '09:00' }
    ]
    const seen = agentSettingsView({ ...DEFAULT_SETTINGS, snoozePresets }, instances).snooze.presets
    const send = (saw?: unknown) =>
      agentPatch(
        change({ setting: 'snoozePresets', presets: [{ type: 'after', minutes: 5 }], seen: saw }),
        context({ snoozePresets })
      )
    expect(send(seen).ok).toBe(true)
    expect(send().ok).toBe(true)
    expect(send(seen.slice(1))).toMatchObject(stale)
    expect(send(seen.toReversed())).toMatchObject(stale)
  })
})

describe('the snooze options', () => {
  const presets = (...list: Array<unknown>) => ({ setting: 'snoozePresets', presets: list })
  const after = (minutes: unknown) => ({ type: 'after', minutes })

  it('sorts them soonest first, as the desktop does', () => {
    const patch = agentPatch(change(presets({ type: 'at', day: 'tomorrow', time: '09:00' }, after(60))), context())
    expect(patch).toEqual({
      ok: true,
      patch: {
        snoozePresets: [
          { kind: 'after', minutes: 60 },
          { kind: 'at', day: 'tomorrow', time: '09:00' }
        ]
      }
    })
  })

  it('refuses none, too many, two the same and a time that is not one', () => {
    expect(isTaken(presets())).toBe(false)
    expect(isTaken(presets(...Array.from({ length: 9 }, (_, at) => after(at + 1))))).toBe(false)
    expect(isTaken(presets(after(60), after(60)))).toBe(false)
    for (const bad of [
      after(0),
      after(1.5),
      after('60'),
      after(30 * 24 * 60 + 1),
      { type: 'at', day: 'today', time: '25:00' },
      { type: 'at', day: 'someday', time: '09:00' },
      { type: 'at', day: 'today' },
      { type: 'never' }
    ]) {
      expect(isTaken(presets(bad, after(5)))).toBe(false)
    }
  })
})

describe('the helpers', () => {
  const helper = (role: string, providerId: string | null, model: string | null = null) => ({
    setting: 'helper',
    role,
    providerId,
    model
  })

  it('sets the account and its model together', () => {
    expect(agentPatch(change(helper('threadTitles', 'claude:default', 'haiku')), context())).toEqual({
      ok: true,
      patch: { titleAgent: 'claude', titleInstance: 'claude:default', titleModel: 'haiku' }
    })
    expect(agentPatch(change(helper('commitMessages', 'codex:default')), context({ commitModel: 'opus' }))).toEqual({
      ok: true,
      patch: { commitAgent: 'codex', commitInstance: 'codex:default', commitModel: '' }
    })
    expect(agentPatch(change(helper('jobReviews', null)), context())).toEqual({
      ok: true,
      patch: { jobReviewer: '', jobReviewerModel: '' }
    })
  })

  it('refuses an account that cannot do it and a model that is not the account’s', () => {
    expect(isTaken(helper('threadTitles', 'gemini:default'))).toBe(false)
    expect(isTaken(helper('jobReviews', 'gemini:default'))).toBe(false)
    expect(isTaken(helper('threadTitles', 'claude:old'))).toBe(false)
    expect(isTaken(helper('threadTitles', 'claude:default', '--dangerously'))).toBe(false)
    expect(isTaken(helper('threadTitles', null, 'haiku'))).toBe(false)
  })

  it('shows who does what and who else could', () => {
    const { settings } = context({ titleAgent: 'claude', titleInstance: 'claude:default', titleModel: 'haiku' })
    const [titles, commits, reviews] = agentSettingsView(settings, instances).helpers
    expect(titles).toEqual({
      role: 'threadTitles',
      providerId: 'claude:default',
      model: 'haiku',
      choices: ['claude:default', 'codex:default']
    })
    expect(commits).toMatchObject({ providerId: null, model: null })
    expect(reviews).toMatchObject({ providerId: null, choices: ['claude:default', 'codex:default'] })
  })
})

describe('accountsOf', () => {
  it('names the accounts whose models a change needs', () => {
    const steps = [{ providerId: 'a', model: null }]
    expect(accountsOf({ setting: 'fallbackChain', steps })).toEqual(['a'])
    expect(accountsOf({ setting: 'helper', role: 'jobReviews', providerId: 'b', model: null })).toEqual(['b'])
    expect(accountsOf({ setting: 'toggle', key: 'autoSettle', value: true } satisfies SettingChange)).toEqual([])
  })
})
