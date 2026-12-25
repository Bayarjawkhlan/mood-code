import type { ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { FIRST_AGENTS } from './constants'

type Statuses = Record<string, ProviderInstanceStatus>

// Some agents have no command to install them, only a sentence that says where to get them.
export const isInstallCommand = (hint: string) => /^(npm|curl|brew|uv) /.test(hint)

// What is on this computer, and the two best known ones. The rest waits behind a button.
export const firstAgents = (instances: ReadonlyArray<ProviderInstance>, statuses: Statuses) =>
  instances.filter(({ id, kind }) => {
    const status = statuses[id]
    if (FIRST_AGENTS.includes(kind)) return true
    if (status === undefined || status.state === 'notInstalled') return false
    // Most agents are off in a new install, so off alone does not say that the program is here.
    if (status.state !== 'disabled') return true
    // Ollama runs through the program of Claude, so its binary is the wrong one to ask about.
    return status.ollama ? status.ollama.setup !== 'notInstalled' : status.binary !== null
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
