import type { ModelChoice } from '@/features/models/types'
import type { CatalogModel, EnvironmentProbe, ProviderInstance, ProviderInstanceStatus, SshProbe } from '@/lib/ipc'

// What a remote environment tells a client about its agents; `models` has only the catalogs it has loaded.
export type RemoteProviders = {
  instances: Array<ProviderInstance>
  statuses: Array<ProviderInstanceStatus>
  models: Record<string, Array<CatalogModel>>
  lastChoice: ModelChoice | null
}

export type RemoteKey = { environmentId: string; id: string }

// `projectId` null is the other machine's home folder, which only a terminal opens; `relative` uses `/`.
export type RemotePath = { environmentId: string; projectId: string | null; relative: string }

export type AddStep =
  | { kind: 'form' }
  | { kind: 'checking' }
  | { kind: 'waiting'; probe: EnvironmentProbe }
  // Over SSH this Mac pins the other computer's key: the user checks it here, no Allow is asked over there.
  | { kind: 'confirmSsh'; probe: SshProbe }
  | { kind: 'pairingSsh'; probe: SshProbe }

export type AddMethod = 'link' | 'ssh'
