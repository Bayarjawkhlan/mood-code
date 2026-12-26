import { expect, it } from 'vitest'
import type { Schedule } from '@/features/schedules/types'
import type { Bot } from '@/lib/ipc'
import { usesOf } from './uses'

const bot = (id: string, isOn: boolean, when?: unknown) =>
  ({ id, name: id, github: { enabled: isOn }, triggers: when ? [{ when }] : [] }) as unknown as Bot

const automation = (id: string, when: unknown) => ({ id, name: id, triggers: [{ when }] }) as unknown as Schedule

it('names the bots and automations that stop without GitHub', () => {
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
})

it('names each trigger that stops without Linear or Slack, with its bot', () => {
  const trigger = (id: string, type: string) => ({ id, name: id, when: { type } })
  const world = {
    bots: [
      { ...bot('Moss', false), triggers: [trigger('labels', 'linear'), trigger('asked', 'slack')] } as unknown as Bot,
      bot('daily', false, { type: 'schedule' })
    ],
    schedules: []
  }
  expect(usesOf('linear', world)).toEqual([
    { id: 'jobs', kind: 'jobs' },
    { id: 'trigger:labels', kind: 'trigger', name: 'labels', bot: 'Moss' }
  ])
  expect(usesOf('slack', world)).toEqual([{ id: 'trigger:asked', kind: 'trigger', name: 'asked', bot: 'Moss' }])
})
