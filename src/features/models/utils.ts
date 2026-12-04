import { ACCESS_OPTIONS } from '@/features/settings/constants'
import type { Access, Account, AgentKind, Catalog, CatalogModel, UsageWindow } from '@/lib/ipc'

import { EFFORT_LABELS, PROVIDERS, WINDOW_LENGTHS_MS } from './constants'
import type { AccountUsage, AccountsSnapshot, ModelChoice, PickerRow, PickerTab, UsageStatus } from './types'

export const favoriteKey = (accountId: string, model: string) => `${accountId}:${model}`

// Account ids are built by accounts.rs as `<provider>:<config dir, or "default">`.
export const defaultAccountId = (provider: AgentKind) => `${provider}:default`

export const accountIdProvider = (accountId: string) =>
  PROVIDERS.find((provider) => accountId.startsWith(`${provider.id}:`))?.id ?? null

const placeholderModel = (id: string): CatalogModel => ({
  id,
  displayName: id,
  description: '',
  efforts: [],
  defaultEffort: null,
  supportsFast: false
})

export const pickerRows = (
  tab: PickerTab,
  accounts: ReadonlyArray<Account>,
  catalogs: Record<string, Catalog>,
  favorites: ReadonlyArray<string>,
  sessionProvider: AgentKind | undefined
): Array<PickerRow> => {
  const row = (account: Account, model: CatalogModel): PickerRow => ({
    key: favoriteKey(account.id, model.id),
    account,
    model,
    needsNewSession: sessionProvider !== undefined && account.provider !== sessionProvider
  })
  if (tab.kind === 'account') {
    const account = accounts.find((entry) => entry.id === tab.accountId)
    return account ? (catalogs[account.id]?.models ?? []).map((model) => row(account, model)) : []
  }
  return favorites.flatMap((key) => {
    const account = accounts.find((entry) => key.startsWith(`${entry.id}:`))
    if (!account) return []
    const modelId = key.slice(account.id.length + 1)
    const model = catalogs[account.id]?.models.find((entry) => entry.id === modelId)
    return [row(account, model ?? placeholderModel(modelId))]
  })
}

export const favoriteAccountIds = (favorites: ReadonlyArray<string>, accounts: ReadonlyArray<Account>) =>
  accounts.filter((account) => favorites.some((key) => key.startsWith(`${account.id}:`))).map((account) => account.id)

export const choiceForModel = (
  current: ModelChoice,
  account: Account,
  model: CatalogModel,
  catalog: Catalog | undefined
): ModelChoice => ({
  accountId: account.id,
  model: model.id,
  effort: current.effort !== null && model.efforts.includes(current.effort) ? current.effort : null,
  fast: current.fast && model.supportsFast && !catalog?.fastUnavailable,
  ultracode: current.ultracode && account.provider === 'claude',
  access: current.access
})

export const fastBlocker = (model: CatalogModel | undefined, catalog: Catalog | undefined, isDefault: boolean) => {
  if (catalog?.fastUnavailable) return catalog.fastUnavailable
  if (isDefault) return 'Pick a model to use fast mode.'
  if (!model) return 'Fast mode is unknown until the model list loads.'
  return model.supportsFast ? null : `${model.displayName} has no fast mode.`
}

export const providerLabel = (provider: AgentKind) =>
  PROVIDERS.find((entry) => entry.id === provider)?.label ?? provider

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)

export const effortLabel = (effort: string) => EFFORT_LABELS[effort] ?? capitalize(effort)

export const choiceLabel = (choice: ModelChoice | null, models: ReadonlyArray<CatalogModel> | undefined) => {
  if (!choice) return 'Choose a model'
  const { model, effort } = choice
  const name =
    model === null ? 'Default' : (models?.find((entry) => entry.id === model)?.displayName ?? capitalize(model))
  return effort ? `${name} ${effortLabel(effort)}` : name
}

export const accountSummary = (account: Account) =>
  [account.email ?? account.label, account.plan].filter((part) => part !== null).join(' · ')

export const accountBadges = (accounts: ReadonlyArray<Account>) => {
  const badges: Record<string, string> = {}
  for (const provider of PROVIDERS) {
    const own = accounts.filter((account) => account.provider === provider.id)
    const initial = (account: Account) => ((account.email ?? account.label).match(/[a-z0-9]/i)?.[0] ?? '?').toUpperCase()
    const unique = new Set(own.map(initial)).size === own.length
    own.forEach((account, index) => {
      badges[account.id] = unique ? initial(account) : String(index + 1)
    })
  }
  return badges
}

export const sortAccounts = (accounts: ReadonlyArray<Account>) =>
  PROVIDERS.flatMap((provider) =>
    accounts
      .filter((account) => account.provider === provider.id)
      .sort((a, b) => Number(a.configDir !== null) - Number(b.configDir !== null))
  )

export const windowTitle = (window: UsageWindow) => {
  switch (window.kind) {
    case 'fiveHour':
      return 'Session'
    case 'weekly':
      return 'Weekly'
    case 'weeklyModel':
      return `Weekly · ${window.label}`
    case 'other':
      return window.label
  }
}

export const windowLength = (window: UsageWindow): number | null => {
  switch (window.kind) {
    case 'fiveHour':
      return WINDOW_LENGTHS_MS.fiveHour
    case 'weekly':
    case 'weeklyModel':
      return WINDOW_LENGTHS_MS.weekly
    case 'other':
      return null
  }
}

export const percentLeft = (window: UsageWindow) =>
  Math.round(Math.min(1, Math.max(0, 1 - window.usedFraction)) * 100)

export const formatDuration = (ms: number) => {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`
  const days = Math.floor(hours / 24)
  return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`
}

export const formatAge = (fetchedAt: number, now: number) => {
  const ms = now - fetchedAt
  return ms < 60_000 ? 'just now' : `${formatDuration(ms)} ago`
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isProvider = (value: unknown): value is AgentKind => PROVIDERS.some((provider) => provider.id === value)

const isAccess = (value: unknown): value is Access => ACCESS_OPTIONS.some((option) => option.id === value)

const stringOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

const parseAccount = (raw: unknown): Account | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !isProvider(raw.provider)) return null
  return {
    id: raw.id,
    provider: raw.provider,
    configDir: stringOrNull(raw.configDir),
    label: typeof raw.label === 'string' ? raw.label : raw.id,
    email: stringOrNull(raw.email),
    plan: stringOrNull(raw.plan),
    signedIn: raw.signedIn === true,
    signInCommand: stringOrNull(raw.signInCommand)
  }
}

const parseWindow = (raw: unknown): UsageWindow | null => {
  if (!isRecord(raw) || typeof raw.usedFraction !== 'number') return null
  const common = { usedFraction: raw.usedFraction, resetsAt: typeof raw.resetsAt === 'number' ? raw.resetsAt : null }
  if (raw.kind === 'fiveHour' || raw.kind === 'weekly') return { kind: raw.kind, ...common }
  if ((raw.kind === 'weeklyModel' || raw.kind === 'other') && typeof raw.label === 'string')
    return { kind: raw.kind, label: raw.label, ...common }
  return null
}

const SAVED_STATUSES: ReadonlyArray<UsageStatus> = ['tokenExpired', 'keychainDenied', 'notSignedIn']

// Values loaded from disk are never fresh: they are as old as their `fetchedAt`.
const parseUsage = (raw: unknown): AccountUsage | null => {
  if (!isRecord(raw) || !Array.isArray(raw.windows)) return null
  const status = SAVED_STATUSES.find((saved) => saved === raw.status) ?? 'stale'
  return {
    windows: raw.windows.map(parseWindow).filter((window) => window !== null),
    fetchedAt: typeof raw.fetchedAt === 'number' ? raw.fetchedAt : null,
    status
  }
}

export const parseChoice = (raw: unknown): ModelChoice | null => {
  if (!isRecord(raw) || typeof raw.accountId !== 'string' || !isAccess(raw.access)) return null
  return {
    accountId: raw.accountId,
    model: stringOrNull(raw.model),
    effort: stringOrNull(raw.effort),
    fast: raw.fast === true,
    ultracode: raw.ultracode === true,
    access: raw.access
  }
}

export const parseAccountsSnapshot = (raw: unknown): AccountsSnapshot | null => {
  if (!isRecord(raw)) return null
  const accounts = Array.isArray(raw.accounts) ? raw.accounts.map(parseAccount).filter((a) => a !== null) : []
  const usage: Record<string, AccountUsage> = {}
  if (isRecord(raw.usage)) {
    for (const [id, value] of Object.entries(raw.usage)) {
      const parsed = parseUsage(value)
      if (parsed) usage[id] = parsed
    }
  }
  return {
    accounts: sortAccounts(accounts),
    usage,
    favorites: Array.isArray(raw.favorites)
      ? raw.favorites.filter((key): key is string => typeof key === 'string')
      : [],
    lastChoice: parseChoice(raw.lastChoice)
  }
}
