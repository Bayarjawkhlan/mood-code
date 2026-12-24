import type { Schedule } from '@/features/schedules/types'
import type { Bot, ConnectionService } from '@/lib/ipc'

export type ConnectionUse = { id: string } & (
  | { kind: 'jobs' | 'git' }
  | { kind: 'bot' | 'automation'; name: string }
  | { kind: 'trigger'; name: string; bot: string }
)

type World = {
  bots: ReadonlyArray<Pick<Bot, 'id' | 'name' | 'github' | 'triggers'>>
  schedules: ReadonlyArray<Pick<Schedule, 'id' | 'name' | 'triggers'>>
}

const githubUses = ({ bots, schedules }: World): Array<ConnectionUse> => [
  { id: 'git', kind: 'git' },
  { id: 'jobs', kind: 'jobs' },
  ...bots
    .filter(({ github, triggers }) => github.enabled || triggers.some(({ when }) => when.type === 'github'))
    .map(({ id, name }) => ({ id: `bot:${id}`, kind: 'bot' as const, name })),
  ...schedules
    .filter(({ triggers }) => triggers.some(({ when }) => when.type === 'github'))
    .map(({ id, name }) => ({ id: `automation:${id}`, kind: 'automation' as const, name }))
]

const triggersOn = (service: ConnectionService, { bots }: World): Array<ConnectionUse> =>
  bots.flatMap((bot) =>
    bot.triggers
      .filter(({ when }) => when.type === service)
      .map(({ id, name }) => ({ id: `trigger:${id}`, kind: 'trigger' as const, name, bot: bot.name }))
  )

// Everything that stops when the connection goes. The card and the question before disconnecting both name it.
export const usesOf = (service: ConnectionService | 'github', world: World): Array<ConnectionUse> => {
  switch (service) {
    case 'github':
      return githubUses(world)
    case 'linear':
      return [{ id: 'jobs', kind: 'jobs' }, ...triggersOn(service, world)]
    case 'slack':
      return triggersOn(service, world)
  }
}
