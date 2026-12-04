import { toast } from 'sonner'
import { create } from 'zustand'

import { type Account, type AccountRef, type AgentKind, type Catalog, type UsageWindow, ipc } from '@/lib/ipc'

import type { AccountUsage, AccountsSnapshot, CatalogLoad, ModelChoice, RemovedAccount, UsageStatus } from './types'
import { favoriteKey, parseAccountsSnapshot, sortAccounts } from './utils'

type AccountsStore = {
  accounts: Array<Account>
  catalogs: Record<string, Catalog>
  catalogLoads: Record<string, CatalogLoad>
  usage: Record<string, AccountUsage>
  usageLoading: Record<string, boolean>
  favorites: Array<string>
  lastChoice: ModelChoice | null
  detect: () => Promise<void>
  addFromFolder: (provider: AgentKind, dir: string) => Promise<Account | null>
  remove: (id: string) => RemovedAccount | null
  restore: (removed: RemovedAccount) => boolean
  loadCatalog: (id: string, options?: { force?: boolean }) => Promise<void>
  refreshUsage: (id: string) => Promise<void>
  recordUsage: (ref: AccountRef, windows: Array<UsageWindow>) => void
  accountFor: (ref: AccountRef) => Account | undefined
  defaultAccount: (provider: AgentKind) => Account | undefined
  toggleFavorite: (accountId: string, model: string) => void
  setLastChoice: (choice: ModelChoice) => void
}

const refOf = (account: Account): AccountRef => ({ provider: account.provider, configDir: account.configDir })

const withoutKey = <T>(record: Record<string, T>, key: string) => {
  const { [key]: _removed, ...rest } = record
  return rest
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const useAccounts = create<AccountsStore>()((set, get) => ({
  accounts: [],
  catalogs: {},
  catalogLoads: {},
  usage: {},
  usageLoading: {},
  favorites: [],
  lastChoice: null,

  detect: async () => {
    const added = get().accounts.filter((account) => account.configDir !== null)
    const [defaults, reinspected] = await Promise.all([
      ipc.accountsDetect(),
      Promise.all(
        added.map((account) =>
          ipc.accountInspect(account.provider, account.configDir ?? '').catch((error: unknown) => {
            console.error(`Could not inspect ${account.id}`, error)
            return account
          })
        )
      )
    ])
    set((state) => ({
      accounts: sortAccounts([...defaults, ...reinspected]),
      // A failed load usually means "not signed in"; let the next open try again.
      catalogLoads: Object.fromEntries(
        Object.entries(state.catalogLoads).filter(([, load]) => load.status === 'loading')
      )
    }))
  },

  addFromFolder: async (provider, dir) => {
    const account = await ipc.accountInspect(provider, dir)
    if (get().accounts.some((existing) => existing.id === account.id)) {
      toast(`${account.label} is already in the list`)
      return null
    }
    set((state) => ({ accounts: sortAccounts([...state.accounts, account]) }))
    return account
  },

  remove: (id) => {
    const state = get()
    const account = state.accounts.find((entry) => entry.id === id)
    if (!account || account.configDir === null) return null
    const owns = (key: string) => key.startsWith(`${id}:`)
    const removed: RemovedAccount = {
      account,
      catalog: state.catalogs[id],
      usage: state.usage[id],
      favorites: state.favorites.flatMap((key, index) => (owns(key) ? [{ index, key }] : [])),
      lastChoice: state.lastChoice?.accountId === id ? state.lastChoice : null
    }
    set({
      accounts: state.accounts.filter((entry) => entry.id !== id),
      catalogs: withoutKey(state.catalogs, id),
      catalogLoads: withoutKey(state.catalogLoads, id),
      usage: withoutKey(state.usage, id),
      favorites: state.favorites.filter((key) => !owns(key)),
      lastChoice: removed.lastChoice ? null : state.lastChoice
    })
    return removed
  },

  restore: ({ account, catalog, usage, favorites, lastChoice }) => {
    if (get().accounts.some((entry) => entry.id === account.id)) return false
    set((state) => {
      const restoredFavorites = state.favorites.filter((key) => !favorites.some((entry) => entry.key === key))
      for (const { index, key } of favorites) restoredFavorites.splice(index, 0, key)
      return {
        accounts: sortAccounts([...state.accounts, account]),
        catalogs: catalog ? { ...state.catalogs, [account.id]: catalog } : state.catalogs,
        usage: usage ? { ...state.usage, [account.id]: usage } : state.usage,
        favorites: restoredFavorites,
        lastChoice: state.lastChoice ?? lastChoice
      }
    })
    return true
  },

  loadCatalog: async (id, options) => {
    const { accounts, catalogs, catalogLoads } = get()
    const account = accounts.find((entry) => entry.id === id)
    if (!account || catalogLoads[id]?.status === 'loading') return
    if (catalogs[id] && !options?.force) return
    set((state) => ({ catalogLoads: { ...state.catalogLoads, [id]: { status: 'loading' } } }))
    try {
      const catalog = await ipc.providerCatalog(refOf(account))
      set((state) => ({
        catalogs: { ...state.catalogs, [id]: catalog },
        catalogLoads: withoutKey(state.catalogLoads, id)
      }))
    } catch (error) {
      set((state) => ({
        catalogLoads: { ...state.catalogLoads, [id]: { status: 'failed', message: errorMessage(error) } }
      }))
    }
  },

  refreshUsage: async (id) => {
    const account = get().accounts.find((entry) => entry.id === id)
    if (!account || get().usageLoading[id]) return
    const keep = (status: UsageStatus) =>
      set((state) => ({
        usage: { ...state.usage, [id]: { windows: [], fetchedAt: null, ...state.usage[id], status } }
      }))
    if (!account.signedIn) {
      keep('notSignedIn')
      return
    }
    set((state) => ({ usageLoading: { ...state.usageLoading, [id]: true } }))
    try {
      const read = await ipc.usageRead(refOf(account))
      switch (read.type) {
        case 'fresh':
          set((state) => ({
            usage: {
              ...state.usage,
              [id]: { windows: read.usage.windows, fetchedAt: read.usage.fetchedAt, status: 'fresh' }
            }
          }))
          break
        case 'notSignedIn':
        case 'tokenExpired':
        case 'keychainDenied':
          keep(read.type)
          break
      }
    } catch (error) {
      console.error(`Could not read usage for ${id}`, error)
      keep('stale')
    } finally {
      set((state) => ({ usageLoading: withoutKey(state.usageLoading, id) }))
    }
  },

  recordUsage: (ref, windows) => {
    const account = get().accountFor(ref)
    if (!account) return
    set((state) => ({
      usage: { ...state.usage, [account.id]: { windows, fetchedAt: Date.now(), status: 'fresh' } }
    }))
  },

  accountFor: (ref) =>
    get().accounts.find((account) => account.provider === ref.provider && account.configDir === ref.configDir),

  defaultAccount: (provider) => {
    const own = get().accounts.filter((account) => account.provider === provider)
    return own.find((account) => account.configDir === null) ?? own[0]
  },

  toggleFavorite: (accountId, model) =>
    set((state) => {
      const key = favoriteKey(accountId, model)
      return {
        favorites: state.favorites.includes(key)
          ? state.favorites.filter((entry) => entry !== key)
          : [...state.favorites, key]
      }
    }),

  setLastChoice: (choice) => set({ lastChoice: choice })
}))

export const accountsSnapshot = (): AccountsSnapshot => {
  const { accounts, usage, favorites, lastChoice } = useAccounts.getState()
  return { accounts, usage, favorites, lastChoice }
}

export const hydrateAccounts = (data: unknown) => {
  const parsed = parseAccountsSnapshot(data)
  if (parsed) useAccounts.setState(parsed)
}

// Catalogs are not loaded here: the model picker loads them when it opens.
export const initAccounts = () =>
  useAccounts
    .getState()
    .detect()
    .catch((error: unknown) => console.error('Could not detect accounts', error))
