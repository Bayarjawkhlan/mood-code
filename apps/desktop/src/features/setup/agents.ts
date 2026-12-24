import type { ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { FIRST_AGENTS } from './constants'

type Statuses = Record<string, ProviderInstanceStatus>

// Some agents have no command to install them, only a sentence that says where to get them.
export const isInstallCommand = (hint: string) => /^(npm|curl|brew|uv) /.test(hint)

// What is on this computer, and the two best known ones. The rest waits behind a button.
export const firstAgents = (instances: ReadonlyArray<ProviderInstance>, statuses: Statuses) =>
  instances.filter(({ id, kind }) => {
    const state = statuses[id]?.state
    return FIRST_AGENTS.includes(kind) || (state !== undefined && state !== 'notInstalled')
  })

// A ready agent to name when the default one cannot start a thread.
export const readyInstead = (
  current: ProviderInstance | undefined,
  instances: ReadonlyArray<ProviderInstance>,
  statuses: Statuses
) => {
  const isReady = ({ id }: ProviderInstance) => statuses[id]?.state === 'authenticated'
  if (!current || statuses[current.id] === undefined || isReady(current)) return null
  return instances.find(isReady) ?? null
}
