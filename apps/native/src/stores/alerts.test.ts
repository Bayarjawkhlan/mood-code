import type { ThreadSummary } from '@mood-code/protocol'
import { beforeEach, expect, test, vi } from 'vitest'

import { changeOf, noticeThreadChange, noticeTurnEnd, useAlerts, wantedAlerts } from './alerts'
import { useConnection } from './connection'

vi.mock('expo-secure-store', () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1 }))
vi.mock('@/lib/random', () => ({ randomBytes: () => new Uint8Array() }))

const thread = (over: Partial<ThreadSummary>) =>
  ({
    id: 't-1',
    title: 'A thread',
    status: 'idle',
    pendingApprovals: 0,
    limit: null,
    bot: null,
    ...over
  }) as ThreadSummary

const running = thread({ status: 'running' })
const limit = { resetsAt: null } as unknown as ThreadSummary['limit']

beforeEach(() => useAlerts.setState({ alert: null }))

test('a change is the most urgent thing that happened', () => {
  expect(changeOf(running, thread({ status: 'waitingApproval', pendingApprovals: 1 }))).toBe('needsInput')
  expect(changeOf(running, thread({ status: 'waitingApproval', limit }))).toBe('needsInput')
  expect(changeOf(running, thread({ limit }))).toBe('usageLimit')
  expect(changeOf(running, thread({}))).toBe('finished')
  expect(changeOf(thread({}), running)).toBeNull()
  expect(changeOf(thread({ limit }), thread({ limit }))).toBeNull()
})

test('a second question of a waiting thread is news too', () => {
  const asking = thread({ status: 'waitingApproval', pendingApprovals: 1 })
  expect(changeOf(asking, { ...asking, pendingQuestions: 1 })).toBe('needsInput')
  expect(changeOf(asking, asking)).toBeNull()
})

test('a failed turn takes the place of the alert that it finished', () => {
  noticeThreadChange(running, thread({}), false)
  expect(useAlerts.getState().alert).toMatchObject({ kind: 'finished', threadId: 't-1' })
  noticeTurnEnd(thread({}), 'failed', false)
  expect(useAlerts.getState().alert).toMatchObject({ kind: 'failed', threadId: 't-1' })
})

test('a failed turn is not called finished when its own alert is off', () => {
  const { settings } = useConnection.getState()
  useConnection.setState({ settings: { ...settings, alertFailed: false } })
  noticeThreadChange(running, thread({}), false)
  noticeTurnEnd(thread({}), 'failed', false)
  expect(useAlerts.getState().alert).toBeNull()
  useConnection.setState({ settings })
})

test('an open thread, a done turn and a usage limit raise no failure', () => {
  noticeTurnEnd(thread({}), 'failed', true)
  noticeTurnEnd(thread({}), 'done', false)
  noticeTurnEnd(thread({ limit }), 'failed', false)
  expect(useAlerts.getState().alert).toBeNull()
})

test('the same choices go to the banner and to push', () => {
  const { settings } = useConnection.getState()
  expect(
    wantedAlerts({ ...settings, alertApprovals: true, alertFinished: false, alertFailed: true, alertLimit: false })
  ).toEqual(['needsInput', 'failed'])
})
