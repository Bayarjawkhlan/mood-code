import { describe, expect, it } from 'vitest'
import type { SettingChange } from '@mood-code/protocol'
import '@/lib/test-page'
import type { Settings } from '@/features/settings/types'
import type { ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { PHONE_TOGGLES, accountCommand, maskEmail, serverSettingsView, settingsPatch } from './settings'

const instance = (id: string, kind: ProviderInstance['kind'], enabled = true) =>
  ({ id, kind, displayName: id, enabled, configDir: null }) as unknown as ProviderInstance

const status = (id: string, patch: Partial<ProviderInstanceStatus>): ProviderInstanceStatus => ({
  id,
  state: 'authenticated',
  binary: '/usr/local/bin/claude',
  version: '2.0.0',
  signedIn: true,
  email: 'someone@example.com',
  plan: 'max',
  signInCommand: null,
  signOutCommand: 'claude auth logout',
  installHint: '',
  checkedAt: 0,
  ...patch
})

const claude = instance('claude:default', 'claude')
const codex = instance('codex:default', 'codex')
const off = instance('codex:work', 'codex', false)
const instances = [claude, codex, off]

const settings = {
  access: 'autoEdits',
  defaultAgent: 'claude',
  defaultModel: 'opus',
  defaultEffort: '',
  terminalShell: '/bin/zsh',
  fallbackChain: [],
  snoozePresets: [],
  ...Object.fromEntries(PHONE_TOGGLES.map((key) => [key, false]))
} as unknown as Settings

const context = { settings, instances, modelIdsOf: () => [], now: new Date() }

describe('settingsPatch', () => {
  it('takes a known access level and refuses anything else', () => {
    expect(settingsPatch({ setting: 'access', access: 'full' }, context)).toEqual({
      ok: true,
      patch: { access: 'full' },
      appliesDefault: false
    })
    const unknown = { setting: 'access', access: 'root' } as unknown as SettingChange
    expect(settingsPatch(unknown, context).ok).toBe(false)
  })

  it('takes only switches on the allow-list', () => {
    for (const key of PHONE_TOGGLES) {
      expect(settingsPatch({ setting: 'toggle', key, value: true }, context)).toEqual({
        ok: true,
        patch: { [key]: true },
        appliesDefault: false
      })
    }
    for (const key of ['terminalShell', 'customFormatters', 'skippedUpdateVersion', 'update', '__proto__', 'theme']) {
      expect(settingsPatch({ setting: 'toggle', key, value: true }, context).ok).toBe(false)
    }
  })

  it('refuses a switch value that is not a boolean', () => {
    const change = { setting: 'toggle', key: 'autoSettle', value: '/bin/sh' } as unknown as SettingChange
    expect(settingsPatch(change, context).ok).toBe(false)
  })

  it('refuses an unknown kind of change', () => {
    const change = { setting: 'terminalShell', value: '/bin/sh' } as unknown as SettingChange
    expect(settingsPatch(change, context)).toMatchObject({ ok: false })
  })

  it('sets the default model on an enabled account only', () => {
    const pick = { providerId: 'codex:default', model: 'gpt-5', effort: 'high' }
    expect(settingsPatch({ setting: 'defaultModel', pick }, context)).toEqual({
      ok: true,
      patch: { defaultAgent: 'codex', defaultInstance: 'codex:default', defaultModel: 'gpt-5', defaultEffort: 'high' },
      appliesDefault: true
    })
    const disabled = { providerId: 'codex:work', model: null, effort: null }
    expect(settingsPatch({ setting: 'defaultModel', pick: disabled }, context).ok).toBe(false)
    const missing = { providerId: 'nope', model: null, effort: null }
    expect(settingsPatch({ setting: 'defaultModel', pick: missing }, context).ok).toBe(false)
  })

  it('drops the effort with the CLI default model and refuses oversized ids', () => {
    const pick = { providerId: 'claude:default', model: null, effort: 'high' }
    expect(settingsPatch({ setting: 'defaultModel', pick }, context)).toMatchObject({
      ok: true,
      patch: { defaultModel: '', defaultEffort: '' }
    })
    const long = { providerId: 'claude:default', model: 'x'.repeat(201), effort: null }
    expect(settingsPatch({ setting: 'defaultModel', pick: long }, context).ok).toBe(false)
  })
})

describe('maskEmail', () => {
  it('keeps only the first letter and the top-level domain', () => {
    expect(maskEmail('someone@example.com')).toBe('s•••@e•••.com')
    expect(maskEmail('no-at-sign')).toBe('•••')
  })
})

describe('serverSettingsView', () => {
  it('masks emails, hides plans of signed-out accounts and lists only allowed switches', () => {
    const view = serverSettingsView({
      settings,
      defaultInstance: claude,
      instances,
      statuses: {
        'claude:default': status('claude:default', {}),
        'codex:default': status('codex:default', {
          state: 'notSignedIn',
          signedIn: false,
          email: null,
          signInCommand: 'codex login',
          signOutCommand: null
        })
      }
    })
    expect(view.accounts[0]).toMatchObject({ email: 's•••@e•••.com', canSignOut: true, canSignIn: false })
    expect(view.accounts[1]).toMatchObject({ state: 'notSignedIn', email: null, canSignIn: true })
    expect(view.accounts[2]).toMatchObject({ state: 'disabled', canSignIn: false, canSignOut: false })
    expect(JSON.stringify(view)).not.toContain('someone@example.com')
    expect(JSON.stringify(view)).not.toContain('/bin/zsh')
    expect(view.defaultModel).toEqual({ providerId: 'claude:default', model: 'opus', effort: null })
    expect(view.toggles.map((toggle) => toggle.key)).toEqual([...PHONE_TOGGLES])
  })
})

describe('accountCommand', () => {
  const statuses = {
    'claude:default': status('claude:default', {}),
    'codex:default': status('codex:default', { state: 'notSignedIn', signInCommand: 'codex login' })
  }

  it('runs only the desktop’s own sign-in or sign-out command for the account’s state', () => {
    expect(accountCommand('claude:default', 'signOut', instances, statuses)).toMatchObject({
      ok: true,
      command: 'claude auth logout'
    })
    expect(accountCommand('codex:default', 'signIn', instances, statuses)).toMatchObject({
      ok: true,
      command: 'codex login'
    })
    expect(accountCommand('claude:default', 'signIn', instances, statuses)).toMatchObject({ ok: false })
    expect(accountCommand('nope', 'signOut', instances, statuses)).toMatchObject({ ok: false, code: 'notFound' })
  })
})
