import type { Access, CatalogModel, ProviderInstance, UsageWindow } from '@/lib/ipc'

// A null model or effort means the CLI's own default.
export type ModelChoice = {
  instanceId: string
  model: string | null
  effort: string | null
  fast: boolean
  ultracode: boolean
  access: Access
}

export type UsageStatus = 'fresh' | 'stale' | 'tokenExpired' | 'keychainDenied' | 'notSignedIn'

export type InstanceUsage = {
  windows: Array<UsageWindow>
  // When `windows` were read (Unix ms); null when nothing was ever read.
  fetchedAt: number | null
  status: UsageStatus
}

export type CatalogLoad = { status: 'loading' } | { status: 'failed'; message: string }

export type ProvidersSnapshot = {
  usage: Record<string, InstanceUsage>
  lastChoice: ModelChoice | null
}

export type PickerTab = { kind: 'favorites' } | { kind: 'instance'; instanceId: string }

export type PickerRow = {
  key: string
  instance: ProviderInstance
  model: CatalogModel
  needsNewSession: boolean
}

export type ModelEntry = { model: CatalogModel; isCustom: boolean; isHidden: boolean; isFavorite: boolean }
