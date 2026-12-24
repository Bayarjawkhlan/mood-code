import { expect, it } from 'vitest'
import type { Schedule } from '@/features/schedules/types'
import type { Bot } from '@/lib/ipc'
import { usesOf } from './uses'

const bot = (id: string, isOn: boolean, when?: unknown) =>
  ({ id, name: id, github: { enabled: isOn }, triggers: when ? [{ when }] : [] }) as unknown as Bot

const automation = (id: string, when: unknown) => ({ id, name: id, triggers: [{ when }] }) as unknown as Schedule

it('names the bots and automations that stop without GitHub, and none of them for Linear', () => {
  const world = {
    bots: [
      bot('listens', true),
      bot('triggered', false, { type: 'github' }),
      bot('daily', false, { type: 'schedule' })
    ],
    schedules: [automation('on-push', { type: 'github' }), automation('nightly', { type: 'schedule' })]
  }
  expect(usesOf('github', world).map(({ id }) => id)).toEqual([
    'git',
    'jobs',
    'bot:listens',
    'bot:triggered',
    'automation:on-push'
  ])
  expect(usesOf('linear', world)).toEqual([{ id: 'jobs', kind: 'jobs' }])
})
