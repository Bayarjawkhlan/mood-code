import { describe, expect, it } from 'vitest'
import type { CliUpdate, ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { hasPendingUpdate, pendingUpdate, runningOnBinary, updateFamily } from './update-rules'

const update = (skipped: boolean): CliUpdate => ({
  latest: '0.45.0',
  method: { type: 'npm', package: '@openai/codex' },
  command: 'npm i -g @openai/codex@latest',
  runnable: true,
  skipped
})

const status = (id: string, binary: string | null, cliUpdate: CliUpdate | null = null): ProviderInstanceStatus => ({
  id,
  state: 'authenticated',
  binary,
  version: '0.41.0',
  signedIn: true,
  email: null,
  plan: null,
  signInCommand: null,
  signOutCommand: null,
  installHint: '',
  checkedAt: 0,
  update: cliUpdate
})

const instance = (id: string, enabled: boolean) => ({ id, enabled }) as ProviderInstance

describe('pendingUpdate', () => {
  it('hides a skipped version and keeps a newer one', () => {
    expect(pendingUpdate(status('codex:default', '/bin/codex', update(true)))).toBeNull()
    expect(pendingUpdate(status('codex:default', '/bin/codex', update(false)))?.latest).toBe('0.45.0')
    expect(pendingUpdate(undefined)).toBeNull()
  })
})

describe('hasPendingUpdate', () => {
  it('counts only enabled instances', () => {
    const statuses = { 'codex:default': status('codex:default', '/bin/codex', update(false)) }
    expect(hasPendingUpdate([instance('codex:default', false)], statuses)).toBe(false)
    expect(hasPendingUpdate([instance('codex:default', true)], statuses)).toBe(true)
  })
})

describe('updateFamily', () => {
  it('puts Ollama with Claude Code, whose binary it runs', () => {
    expect(updateFamily('ollama')).toBe('claude')
    expect(updateFamily('codex')).toBe('codex')
  })
})

describe('runningOnBinary', () => {
  it('lists running local threads whose instance uses the binary', () => {
    const statuses = {
      'claude:default': status('claude:default', '/bin/claude'),
      'ollama:default': status('ollama:default', '/bin/claude'),
      'codex:default': status('codex:default', '/bin/codex')
    }
    const threads = [
      { id: 'a', instanceId: 'claude:default', turnStartedAt: 1 },
      { id: 'b', instanceId: 'ollama:default', turnStartedAt: 1 },
      { id: 'c', instanceId: 'claude:default', turnStartedAt: null },
      { id: 'd', instanceId: 'codex:default', turnStartedAt: 1 },
      { id: 'e', instanceId: 'claude:default', turnStartedAt: 1, environmentId: 'server' },
      { id: 'f', instanceId: 'claude:default', turnStartedAt: 1, runsOn: 'server' }
    ]
    const running = runningOnBinary(threads, (thread) => thread.instanceId, statuses, '/bin/claude')
    expect(running.map((thread) => thread.id)).toEqual(['a', 'b'])
  })
})
