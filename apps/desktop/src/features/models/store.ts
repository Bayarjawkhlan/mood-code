import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { create } from 'zustand'
import { useSettingsPage } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { leaveFullPage } from '@/features/shell/utils'
import { openCommandOnce } from '@/features/terminal/command-once'
import { commandTabKey, openCommandTab } from '@/features/terminal/utils'
import { ipc } from '@/lib/ipc'
import type {
  AgentKind,
  Catalog,
  InstanceRef,
  ModelPrefs,
  ProviderCapabilities,
  ProviderEnvVarInput,
  ProviderInstance,
  ProviderInstanceDraft,
  ProviderInstanceStatus,
  ProviderKindInfo,
  UsageWindow
} from '@/lib/ipc'
import { SIGN_IN_POLL_MS, SIGN_IN_WATCH_MS } from './constants'
import type { CatalogLoad, InstanceUsage, ModelChoice, ProvidersSnapshot, UsageStatus } from './types'
import { draftOf, errorMessage, isSignedIn, parseProvidersSnapshot, refOf } from './utils'

type ProvidersStore = {
  kinds: Array<ProviderKindInfo>
  instances: Array<ProviderInstance>
  statuses: Record<string, ProviderInstanceStatus>
  detecting: boolean
  catalogs: Record<string, Catalog>
  catalogLoads: Record<string, CatalogLoad>
  usage: Record<string, InstanceUsage>
  usageLoading: Record<string, boolean>
  lastChoice: ModelChoice | null
  waitingUpdates: Array<string>
  // Installs Mood Code started in a terminal, by instance; one that found its program has no entry.
  installs: Record<string, 'running' | 'failed'>
  load: () => Promise<void>
  detect: (ids?: Array<string>, options?: { quiet?: boolean }) => Promise<Array<ProviderInstanceStatus>>
  create: (draft: ProviderInstanceDraft) => Promise<ProviderInstance>
  update: (id: string, patch: Partial<ProviderInstanceDraft>) => Promise<void>
  remove: (id: string) => Promise<void>
  setEnv: (id: string, vars: Array<ProviderEnvVarInput>) => Promise<void>
  setModels: (id: string, models: ModelPrefs) => Promise<void>
  loadCatalog: (id: string, options?: { force?: boolean }) => Promise<void>
  refreshUsage: (id: string) => Promise<void>
  recordUsage: (ref: InstanceRef, windows: Array<UsageWindow>) => void
  instanceFor: (ref: InstanceRef) => ProviderInstance | undefined
  defaultInstance: (kind: AgentKind) => ProviderInstance | undefined
  setLastChoice: (choice: ModelChoice) => void
}

const withoutKey = <T>(record: Record<string, T>, key: string) => {
  const { [key]: _removed, ...rest } = record
  return rest
}

const replaced = (instances: Array<ProviderInstance>, next: ProviderInstance) =>
  instances.map((instance) => (instance.id === next.id ? next : instance))

const writeQueues = new Map<string, Promise<unknown>>()
const writeCounts = new Map<string, number>()

// Each write sends a whole record, so writes to one instance run one at a time, each built from the state current
// when it starts. `isLatest` tells a write whether a later one is queued, whose answer would supersede its own.
const queueWrite = <T>(id: string, write: (isLatest: () => boolean) => Promise<T>) => {
  const ticket = (writeCounts.get(id) ?? 0) + 1
  writeCounts.set(id, ticket)
  const run = (writeQueues.get(id) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => write(() => writeCounts.get(id) === ticket))
  writeQueues.set(id, run)
  return run
}

export const useProviders = create<ProvidersStore>()((set, get) => ({
  kinds: [],
  instances: [],
  statuses: {},
  detecting: false,
  catalogs: {},
  catalogLoads: {},
  usage: {},
  usageLoading: {},
  lastChoice: null,
  waitingUpdates: [],
  installs: {},

  load: async () => {
    const [kinds, instances] = await Promise.all([ipc.providersKinds(), ipc.providersList()])
    set({ kinds, instances })
    await get().detect()
  },

  // `quiet` (background polling) leaves "Checking…" alone and keeps the failed loads of still signed-out instances.
  detect: async (ids, options) => {
    const quiet = options?.quiet === true
    if (!quiet) set({ detecting: true })
    try {
      const statuses = await ipc.providersDetect(ids ?? null)
      const retried = new Set((quiet ? statuses.filter(isSignedIn) : statuses).map((status) => status.id))
      set((state) => ({
        statuses: { ...state.statuses, ...Object.fromEntries(statuses.map((status) => [status.id, status])) },
        // A failed load usually means "not signed in"; let the next open try again.
        catalogLoads: Object.fromEntries(
          Object.entries(state.catalogLoads).filter(([id, load]) => load.status === 'loading' || !retried.has(id))
        )
      }))
      return statuses
    } finally {
      if (!quiet) set({ detecting: false })
    }
  },

  create: async (draft) => {
    const instance = await ipc.providerCreate(draft)
    set((state) => ({ instances: [...state.instances, instance] }))
    await get().detect([instance.id])
    return instance
  },

  update: async (id, patch) => {
    const isRuntimeChange = await queueWrite(id, async (isLatest) => {
      const current = get().instances.find((instance) => instance.id === id)
      if (!current) return false
      const next = await ipc.providerUpdate(id, { ...draftOf(current), ...patch })
      const changed =
        next.enabled !== current.enabled ||
        next.binaryPath !== current.binaryPath ||
        next.configDir !== current.configDir ||
        next.baseUrl !== current.baseUrl
      set((state) => ({
        instances: isLatest() ? replaced(state.instances, next) : state.instances,
        ...(changed
          ? { catalogs: withoutKey(state.catalogs, id), catalogLoads: withoutKey(state.catalogLoads, id) }
          : {})
      }))
      return changed
    })
    if (isRuntimeChange) await get().detect([id])
  },

  remove: async (id) => {
    await ipc.providerDelete(id)
    set((state) => ({
      instances: state.instances.filter((instance) => instance.id !== id),
      statuses: withoutKey(state.statuses, id),
      catalogs: withoutKey(state.catalogs, id),
      catalogLoads: withoutKey(state.catalogLoads, id),
      usage: withoutKey(state.usage, id),
      lastChoice: state.lastChoice?.instanceId === id ? null : state.lastChoice
    }))
  },

  setEnv: async (id, vars) => {
    await queueWrite(id, async (isLatest) => {
      const next = await ipc.providerSetEnv(id, vars)
      if (isLatest()) set((state) => ({ instances: replaced(state.instances, next) }))
    })
    await get().detect([id])
  },

  // Applied at once so stars and order react instantly; a failed save puts the old preferences back.
  setModels: async (id, models) => {
    const previous = get().instances.find((instance) => instance.id === id)
    if (!previous) return
    set((state) => ({ instances: replaced(state.instances, { ...previous, models }) }))
    await queueWrite(id, async (isLatest) => {
      try {
        const next = await ipc.providerSetModels(id, models)
        if (isLatest()) set((state) => ({ instances: replaced(state.instances, next) }))
      } catch (error) {
        if (isLatest()) {
          set((state) => ({
            instances: state.instances.map((instance) =>
              instance.id === id ? { ...instance, models: previous.models } : instance
            )
          }))
        }
        throw error
      }
    })
  },

  loadCatalog: async (id, options) => {
    const { instances, catalogs, catalogLoads } = get()
    const instance = instances.find((entry) => entry.id === id)
    if (!instance || catalogLoads[id]?.status === 'loading') return
    if (catalogs[id] && !options?.force) return
    set((state) => ({ catalogLoads: { ...state.catalogLoads, [id]: { status: 'loading' } } }))
    try {
      const catalog = await ipc.providerCatalog(refOf(instance))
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
    const { instances, statuses, usageLoading } = get()
    const instance = instances.find((entry) => entry.id === id)
    if (!instance || !instance.usageAccess || !hasUsage(instance.kind) || usageLoading[id]) return
    const keep = (status: UsageStatus) =>
      set((state) => ({
        usage: { ...state.usage, [id]: { windows: [], fetchedAt: null, ...state.usage[id], status } }
      }))
    if (!isSignedIn(statuses[id])) {
      keep('notSignedIn')
      return
    }
    set((state) => ({ usageLoading: { ...state.usageLoading, [id]: true } }))
    try {
      const read = await ipc.usageRead(refOf(instance))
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
    const instance = get().instanceFor(ref)
    if (!instance) return
    set((state) => ({
      usage: { ...state.usage, [instance.id]: { windows, fetchedAt: Date.now(), status: 'fresh' } }
    }))
  },

  instanceFor: (ref) => {
    const own = get().instances.filter((instance) => instance.kind === ref.provider)
    return (
      (ref.instanceId ? own.find((instance) => instance.id === ref.instanceId) : undefined) ??
      own.find((instance) => instance.configDir === ref.configDir)
    )
  },

  defaultInstance: (kind) => {
    const own = get().instances.filter((instance) => instance.kind === kind)
    const enabled = own.filter((instance) => instance.enabled)
    return enabled.find((instance) => instance.configDir === null) ?? enabled[0] ?? own[0]
  },

  setLastChoice: (choice) => set({ lastChoice: choice })
}))

export const capabilitiesOf = (kind: AgentKind): ProviderCapabilities | null =>
  useProviders.getState().kinds.find((info) => info.kind === kind)?.capabilities ?? null

// Null until the kinds load; callers treat that as "cannot", so nothing is offered that may not work.
export const useCapabilities = (kind: AgentKind | undefined) =>
  useProviders((state) => state.kinds.find((info) => info.kind === kind)?.capabilities ?? null)

const hasUsage = (kind: AgentKind) => capabilitiesOf(kind)?.usage === true

export const providersSnapshot = (): ProvidersSnapshot => {
  const { usage, lastChoice } = useProviders.getState()
  return { usage, lastChoice }
}

export const hydrateProviders = (data: unknown) => {
  const parsed = parseProvidersSnapshot(data)
  if (parsed) useProviders.setState(parsed)
}

// Catalogs are not loaded here: the model picker loads them when it opens.
export const initProviders = () =>
  useProviders
    .getState()
    .load()
    .catch((error: unknown) => console.error('Could not load the providers', error))

const watching = new Set<string>()

// Keeps checking an instance after its sign-in moved to the terminal, and says so once it is signed in.
const watchSignIn = (instance: ProviderInstance) => {
  if (watching.has(instance.id)) return
  watching.add(instance.id)
  const until = Date.now() + SIGN_IN_WATCH_MS
  const check = async () => {
    const isGone = !useProviders.getState().instances.some((candidate) => candidate.id === instance.id)
    if (isGone || Date.now() > until) {
      watching.delete(instance.id)
      return
    }
    const [status] = await useProviders
      .getState()
      .detect([instance.id], { quiet: true })
      .catch(() => [])
    if (isSignedIn(status)) {
      watching.delete(instance.id)
      const { displayName } = instance
      toast.success(status?.ollama ? t`${displayName} is ready` : t`${displayName} is signed in`, {
        description: status?.email ?? undefined,
        action: { label: t`Open Providers`, onClick: () => useSettingsPage.getState().open('accounts') }
      })
      return
    }
    window.setTimeout(() => void check(), SIGN_IN_POLL_MS)
  }
  window.setTimeout(() => void check(), SIGN_IN_POLL_MS)
}

// The settings dialog closes so the terminal tab can take the keyboard; the sign-in is checked in the background.
export const signInInTerminal = (instance: ProviderInstance, command: string) => {
  const { displayName } = instance
  const title = instance.kind === 'ollama' ? t`Set up · ${displayName}` : t`Sign in · ${displayName}`
  const tabId = openCommandOnce(`${instance.id} ${command}`, (onActivity) => {
    const tab = openCommandTab(title, null, commandTabKey(), `${command}\r`, (activity) => {
      onActivity(activity)
      if (activity !== 'running')
        void useProviders
          .getState()
          .detect([instance.id])
          .catch(() => undefined)
    })
    return tab.tabId
  })
  useLayout.getState().setTerminalOpen(true)
  leaveFullPage()
  watchSignIn(instance)
  return tabId
}

const setInstall = (id: string, install: 'running' | 'failed' | null) =>
  useProviders.setState(({ installs }) => ({
    installs: install === null ? withoutKey(installs, id) : { ...installs, [id]: install }
  }))

// Only a found program says that an install worked: the command's exit code says nothing reliable, and a shell without
// Mood Code's integration never says that it ended.
export const installInTerminal = (instance: ProviderInstance, command: string): string | null => {
  const { id, displayName } = instance
  if (useProviders.getState().installs[id] === 'running') return null
  setInstall(id, 'running')
  const until = Date.now() + SIGN_IN_WATCH_MS
  let hasRun = false
  let timer = 0
  const check = async (isOver: boolean) => {
    window.clearTimeout(timer)
    if (useProviders.getState().installs[id] !== 'running') return
    const [status] = await useProviders
      .getState()
      .detect([id], { quiet: true })
      .catch(() => [])
    if (useProviders.getState().installs[id] !== 'running') return
    if (status !== undefined && status.state !== 'notInstalled') {
      setInstall(id, null)
      toast.success(t`${displayName} is installed`)
    } else if (isOver || Date.now() > until) {
      setInstall(id, 'failed')
    } else {
      timer = window.setTimeout(() => void check(false), SIGN_IN_POLL_MS)
    }
  }
  const { tabId } = openCommandTab(t`Install · ${displayName}`, null, commandTabKey(), `${command}\r`, (activity) => {
    if (activity === 'running') hasRun = true
    if (activity === 'exited' || (activity === 'idle' && hasRun)) void check(true)
  })
  useLayout.getState().setTerminalOpen(true)
  leaveFullPage()
  timer = window.setTimeout(() => void check(false), SIGN_IN_POLL_MS)
  return tabId
}

export const signOutInTerminal = (instance: ProviderInstance, command: string) => {
  const { displayName } = instance
  openCommandTab(t`Sign out · ${displayName}`, null, commandTabKey(), `${command}\r`, (activity) => {
    if (activity !== 'running')
      void useProviders
        .getState()
        .detect([instance.id])
        .catch(() => undefined)
  })
  useLayout.getState().setTerminalOpen(true)
}
