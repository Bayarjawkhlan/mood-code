import type { Access, Account, CatalogModel, UsageWindow } from '@/lib/ipc'

// A null model or effort means the CLI's own default.
export type ModelChoice = {
  accountId: string
  model: string | null
  effort: string | null
  fast: boolean
  ultracode: boolean
  access: Access
}

export type UsageStatus = 'fresh' | 'stale' | 'tokenExpired' | 'keychainDenied' | 'notSignedIn'

export type AccountUsage = {
  windows: Array<UsageWindow>
  // When `windows` were read (Unix ms); null when nothing was ever read.
  fetchedAt: number | null
  status: UsageStatus
}

export type CatalogLoad = { status: 'loading' } | { status: 'failed'; message: string }

export type AccountsSnapshot = {
  accounts: Array<Account>
  usage: Record<string, AccountUsage>
  favorites: Array<string>
  lastChoice: ModelChoice | null
}

export type PickerTab = { kind: 'favorites' } | { kind: 'account'; accountId: string }

export type PickerRow = {
  key: string
  account: Account
  model: CatalogModel
  // The model belongs to the other provider than the open session's.
  needsNewSession: boolean
}
