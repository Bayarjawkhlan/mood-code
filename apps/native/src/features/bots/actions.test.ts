import type { BotTriggerView } from '@mood-code/protocol'
import { beforeEach, expect, it, vi } from 'vitest'

import { approveTrigger, setTriggerEnabled } from './actions'

const shown = vi.hoisted(() => [] as { title: string; message: string }[])

vi.mock('react-native', () => ({ Alert: { alert: () => undefined } }))
vi.mock('expo-haptics', () => ({}))
vi.mock('expo-router', () => ({ router: {} }))
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }))
vi.mock('expo-secure-store', () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1 }))
vi.mock('@/lib/random', () => ({ randomBytes: () => new Uint8Array() }))
vi.mock('@/connection/session', () => ({}))
vi.mock('@/connection/sync', () => ({}))
vi.mock('@/features/security/confirm-identity', () => ({ confirmIdentity: async () => true }))
vi.mock('@/lib/ask-first', () => ({
  askFirst: async (question: { title: string; message: string }) => {
    shown.push(question)
    return false
  }
}))

const trigger = {
  id: 't1',
  name: 'Tidy \u202epu',
  when: 'Every day\u200b',
  worksIn: { type: 'checkout', projectName: 'shop\u2066' },
  access: 'auto',
  prompt: 'Sort them.\ufeff Then push.'
} as BotTriggerView

beforeEach(() => void (shown.length = 0))

it('names characters nobody would see in what is approved', async () => {
  await approveTrigger('moss', trigger)
  await setTriggerEnabled('moss', trigger, true)
  const [approve, turnOn] = shown
  expect(approve?.title).toContain('Tidy [U+202E]pu')
  expect(approve?.message).toContain('Every day[U+200B]')
  expect(approve?.message).toContain('shop[U+2066]')
  expect(turnOn?.message).toContain('Sort them.[U+FEFF] Then push.')
})

it('names the repository that gets a draft pull request before a yes', async () => {
  const opens = { ...trigger, pullRequestsIn: 'rs/cors' }
  await approveTrigger('moss', opens)
  await setTriggerEnabled('moss', opens, true)
  await setTriggerEnabled('moss', trigger, true)
  expect(shown.map(({ message }) => message.includes('draft pull request in rs/cors'))).toEqual([true, true, false])
})
