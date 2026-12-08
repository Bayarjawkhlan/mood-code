import type { ModelChoice } from '@/features/models/types'
import type { CatalogModel, EnvironmentProbe, ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'

// What a remote environment tells a client about its agents; `models` has only the catalogs it has loaded.
export type RemoteProviders = {
  instances: Array<ProviderInstance>
  statuses: Array<ProviderInstanceStatus>
  models: Record<string, Array<CatalogModel>>
  lastChoice: ModelChoice | null
}

export type RemoteKey = { environmentId: string; id: string }

export type AddStep = { kind: 'form' } | { kind: 'checking' } | { kind: 'waiting'; probe: EnvironmentProbe }
