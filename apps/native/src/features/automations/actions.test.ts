import type { AutomationDetail, AutomationDraft, Command } from '@mood-code/protocol'
import { RequestError } from '@mood-code/protocol/client'
import { beforeEach, expect, it, vi } from 'vitest'

import { saveAutomation, testAutomation } from './actions'

const world = vi.hoisted(() => ({
  sent: [] as unknown[],
  answer: (_command: { type: string }): Promise<unknown> => Promise.resolve({}),
  failures: [] as string[]
}))

vi.mock('react-native', () => ({ Alert: { alert: () => undefined } }))
vi.mock('expo-haptics', () => ({ notificationAsync: async () => undefined, NotificationFeedbackType: {} }))
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }))
vi.mock('expo-secure-store', () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1 }))
vi.mock('@/lib/random', () => ({ randomBytes: () => new Uint8Array() }))
vi.mock('@/lib/ask-first', () => ({ askFirst: async () => true }))
vi.mock('@/connection/sync', () => ({ refreshSchedules: async () => undefined }))
vi.mock('@/features/security/confirm-identity', () => ({ confirmIdentity: async () => true }))
vi.mock('@/features/looks/tell-failure', () => ({
  tellFailure: async (title: string) => void world.failures.push(title)
}))
vi.mock('@/connection/session', () => {
  const request = (command: { type: string }) => {
    world.sent.push(command)
    return world.answer(command)
  }
  return { request, isUnanswered: () => false, errorMessage: String }
})

const draft = { name: 'Triage', instructions: 'Sort them.', access: 'auto', triggers: [] } as unknown as AutomationDraft
const detail = { schedule: { id: 's1' }, version: 'v1', draft } as unknown as AutomationDetail
const types = () => (world.sent as Command[]).map(({ type }) => type)

let readable = true

beforeEach(() => {
  world.sent.length = 0
  world.failures.length = 0
  readable = true
  world.answer = async ({ type }) => {
    if (type === 'testAutomation') return { scheduleId: 's1', sample: false }
    if (type !== 'getAutomation') return {}
    if (!readable) throw new RequestError({ code: 'timeout', message: '', retryable: true })
    return { automation: detail }
  }
})

it('keeps the automation of a test run that began when only reading it failed, and saves that one', async () => {
  readable = false
  const outcome = await testAutomation(null, draft, draft, undefined)
  expect(outcome).toEqual({ saved: { scheduleId: 's1', version: '' }, base: draft, sample: false })
  expect(world.failures).toEqual([])

  readable = true
  world.sent.length = 0
  if (outcome) await saveAutomation(outcome.saved, outcome.base, { ...draft, name: 'Sort' })
  expect(world.sent.slice(0, 2)).toEqual([
    { type: 'getAutomation', scheduleId: 's1' },
    { type: 'saveAutomation', scheduleId: 's1', version: 'v1', draft: { ...draft, name: 'Sort' } }
  ])
})

it('keeps the version it had when a saved automation was tried and could not be read after', async () => {
  readable = false
  const saved = { scheduleId: 's1', version: 'v0' }
  const base = { ...draft, name: 'Before' }
  expect(await testAutomation(saved, base, draft, undefined)).toEqual({ saved, base, sample: false })
})

it('says that a test run did not begin when the start itself failed', async () => {
  world.answer = () => Promise.reject(new Error('no'))
  expect(await testAutomation(null, draft, draft, undefined)).toBeNull()
  expect(types()).toEqual(['testAutomation'])
  expect(world.failures).toEqual(['Could not start the test run'])
})
