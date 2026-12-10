import { describe, expect, it } from 'vitest'
import type { InstanceUsage, ModelChoice } from '@/features/models/types'
import type { ChatItem } from '@/features/workspace/types'
import type { ProviderInstance } from '@/lib/ipc'
import {
  accountLabel,
  canSwitchBack,
  entryChoice,
  handoffParts,
  hasRoom,
  newThreadFallback,
  nextFallback,
  recordLimit
} from './fallback'

const NOW = 1_000_000

const instance = (id: string, kind: ProviderInstance['kind'], enabled = true): ProviderInstance => ({
  id,
  kind,
  displayName: id,
  color: null,
  enabled,
  binaryPath: null,
  configDir: null,
  launchArgs: [],
  env: [],
  models: { favorites: [], order: [], hidden: [], custom: [] },
  usageAccess: true
})

const INSTANCES = [
  instance('work', 'claude'),
  instance('personal', 'claude'),
  instance('codex', 'codex'),
  instance('off', 'codex', false)
]

const full = (resetsAt: number | null): InstanceUsage => ({
  windows: [{ kind: 'fiveHour', usedFraction: 1, resetsAt }],
  fetchedAt: NOW,
  status: 'fresh'
})

const chain = (...ids: Array<string>) => ids.map((instanceId) => ({ instanceId, model: null }))

const choice = (instanceId: string): ModelChoice => ({
  instanceId,
  model: 'opus',
  effort: 'high',
  fast: true,
  ultracode: false,
  access: 'auto'
})

describe('nextFallback', () => {
  const source = { usage: {}, limits: { work: NOW + 60_000 }, now: NOW }

  it('takes the next entry after the current account, in chain order', () => {
    expect(nextFallback(chain('work', 'personal', 'codex'), 'work', INSTANCES, source)?.instance.id).toBe('personal')
    expect(nextFallback(chain('work', 'personal', 'codex'), 'personal', INSTANCES, source)?.instance.id).toBe('codex')
  })

  it('starts at the top when the current account is not in the chain', () => {
    expect(nextFallback(chain('codex', 'personal'), 'work', INSTANCES, source)?.instance.id).toBe('codex')
  })

  it('skips entries without room, turned off or removed', () => {
    const usage = { personal: full(NOW + 1000) }
    const next = nextFallback(chain('work', 'off', 'gone', 'personal', 'codex'), 'work', INSTANCES, {
      ...source,
      usage
    })
    expect(next?.instance.id).toBe('codex')
  })

  it('comes back to an earlier entry only once its limit has reset', () => {
    const limits = { work: NOW - 1, personal: NOW + 1000 }
    expect(
      nextFallback(chain('work', 'personal', 'codex'), 'codex', INSTANCES, { ...source, limits })?.instance.id
    ).toBe('work')
  })

  it('returns null when no entry has room', () => {
    const limits = { work: NOW + 1, personal: null, codex: NOW + 5 }
    expect(nextFallback(chain('work', 'personal', 'codex'), 'work', INSTANCES, { ...source, limits })).toBeNull()
    expect(nextFallback([], 'work', INSTANCES, source)).toBeNull()
  })
})

describe('hasRoom', () => {
  it('counts an unknown reset as no room and a passed one as room', () => {
    expect(hasRoom('a', { usage: {}, limits: { a: null }, now: NOW })).toBe(false)
    expect(hasRoom('a', { usage: {}, limits: { a: NOW }, now: NOW })).toBe(true)
    expect(hasRoom('a', { usage: { a: full(null) }, limits: {}, now: NOW })).toBe(false)
    expect(hasRoom('a', { usage: { a: full(NOW - 1) }, limits: {}, now: NOW })).toBe(true)
  })
})

describe('newThreadFallback', () => {
  it('starts on the first chain entry with room when the usual account is out of usage', () => {
    const usage = { work: full(NOW + 1000) }
    expect(newThreadFallback(choice('work'), chain('work', 'codex'), INSTANCES, usage, NOW)).toEqual({
      instanceId: 'codex',
      model: null,
      effort: null,
      fast: false,
      ultracode: false,
      access: 'auto'
    })
  })

  it('keeps the usual account while it has room', () => {
    expect(newThreadFallback(choice('work'), chain('codex'), INSTANCES, {}, NOW)).toBeNull()
  })
})

describe('entryChoice', () => {
  it('uses the entry model with its default effort, and keeps the access level', () => {
    const catalog = {
      models: [
        {
          id: 'gpt',
          displayName: 'GPT',
          description: '',
          efforts: ['high'],
          defaultEffort: 'high',
          supportsFast: false
        }
      ],
      commands: [],
      account: null,
      fastUnavailable: null
    }
    expect(entryChoice({ instanceId: 'codex', model: 'gpt' }, INSTANCES[2]!, catalog, 'full')).toMatchObject({
      instanceId: 'codex',
      model: 'gpt',
      effort: 'high',
      access: 'full'
    })
  })
})

describe('recordLimit and canSwitchBack', () => {
  it('keeps the first home and adds each account it left', () => {
    const first = recordLimit(undefined, { choice: choice('work'), agent: 'claude' }, 'work', NOW + 10)
    const second = recordLimit(first, { choice: choice('personal'), agent: 'claude' }, 'personal', null)
    expect(second.home.instanceId).toBe('work')
    expect(second.limits).toEqual({ work: NOW + 10, personal: null })
    expect(canSwitchBack(second, {}, NOW)).toBe(false)
    expect(canSwitchBack(second, {}, NOW + 10)).toBe(true)
    expect(canSwitchBack(second, { work: full(NOW + 100) }, NOW + 10)).toBe(false)
  })

  it('never switches back on its own when the home reset is unknown', () => {
    const fallback = recordLimit(undefined, { choice: choice('work'), agent: 'claude' }, 'work', null)
    expect(canSwitchBack(fallback, {}, NOW * 2)).toBe(false)
  })
})

describe('handoffParts', () => {
  const user = (id: string, text: string, handoff = false): ChatItem => ({
    id,
    kind: 'user',
    text,
    images: [],
    messageId: null,
    fileSnapshot: { kind: 'none' },
    ...(handoff && { handoff: true })
  })
  const reply = (id: string, text: string): ChatItem => ({ id, kind: 'assistant', text })

  it('lists every prompt but the interrupted one and earlier hand-offs, and the last three replies', () => {
    const items = [
      user('u1', 'first'),
      reply('a1', 'r1'),
      reply('a2', 'r2'),
      user('h', 'old hand-off', true),
      reply('a3', '  '),
      reply('a4', 'r3'),
      user('u2', 'second'),
      reply('a5', 'r4'),
      user('u3', 'interrupted')
    ]
    expect(handoffParts(items, 'u3')).toEqual({
      prompts: ['first', 'second'],
      replies: ['r2', 'r3', 'r4'],
      interrupted: 'interrupted'
    })
  })

  it('has no interrupted prompt for a switch back', () => {
    expect(handoffParts([user('u1', 'first')], null)).toEqual({ prompts: ['first'], replies: [], interrupted: null })
  })
})

describe('accountLabel', () => {
  it('names an account after its CLI, and only once when the instance carries the CLI name', () => {
    expect(accountLabel('Personal', 'Claude')).toBe('Claude (Personal)')
    expect(accountLabel('Claude', 'Claude')).toBe('Claude')
    expect(accountLabel(' codex ', 'Codex')).toBe('Codex')
    expect(accountLabel('Claude Work', 'Claude')).toBe('Claude Work')
  })
})
