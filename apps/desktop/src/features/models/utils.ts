import { plural, t } from '@lingui/core/macro'
import { parseAccess } from '@/features/settings/utils'
import { translate } from '@/lib/i18n'
import type {
  AgentKind,
  Catalog,
  CatalogModel,
  CliInstallMethod,
  InstanceRef,
  ModelPrefs,
  OllamaStatus,
  ProviderInstance,
  ProviderInstanceDraft,
  ProviderInstanceStatus,
  UsageWindow
} from '@/lib/ipc'
import { CUSTOM_ICON_PX, EFFORT_LABELS, PROVIDERS, SECOND_FOLDER_STEM, WINDOW_LENGTHS_MS } from './constants'
import type {
  InstanceUsage,
  ModelChoice,
  ModelEntry,
  PickerRow,
  PickerTab,
  ProvidersSnapshot,
  UsageStatus
} from './types'

const favoriteKey = (instanceId: string, model: string) => `${instanceId}:${model}`

// Instance ids are built by providers.rs as `<kind>:<default | config folder | uuid>`.
export const defaultInstanceId = (kind: AgentKind) => `${kind}:default`

export const instanceIdKind = (instanceId: string) =>
  PROVIDERS.find((provider) => instanceId.startsWith(`${provider.id}:`))?.id ?? null

export const refOf = (instance: ProviderInstance): InstanceRef => ({
  provider: instance.kind,
  configDir: instance.configDir,
  instanceId: instance.id
})

export const draftOf = (instance: ProviderInstance): ProviderInstanceDraft => ({
  kind: instance.kind,
  displayName: instance.displayName,
  color: instance.color,
  enabled: instance.enabled,
  binaryPath: instance.binaryPath,
  configDir: instance.configDir,
  launchArgs: instance.launchArgs,
  usageAccess: instance.usageAccess,
  icon: instance.icon ?? null,
  baseUrl: instance.baseUrl ?? null
})

export const isSignedIn = (status: ProviderInstanceStatus | undefined) => status?.state === 'authenticated'

const customModel = (id: string, displayName: string): CatalogModel => ({
  id,
  displayName: displayName.trim() === '' ? id : displayName,
  description: '',
  efforts: [],
  defaultEffort: null,
  supportsFast: false
})

// Every model of the instance (the CLI's and custom ones) in the owner's order, hidden ones included.
export const modelEntries = (prefs: ModelPrefs, catalog: Catalog | undefined): Array<ModelEntry> => {
  const listed = catalog?.models ?? []
  const custom = prefs.custom
    .filter((entry) => !listed.some((model) => model.id === entry.id))
    .map((entry) => customModel(entry.id, entry.displayName))
  const all = [...listed, ...custom]
  const rank = (id: string) => {
    const index = prefs.order.indexOf(id)
    return index === -1 ? prefs.order.length + all.findIndex((model) => model.id === id) : index
  }
  return [...all]
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((model) => ({
      model,
      isCustom: custom.includes(model),
      isHidden: prefs.hidden.includes(model.id),
      isFavorite: prefs.favorites.includes(model.id)
    }))
}

// What the picker lists for one instance: visible models, favourites first, then the saved order.
export const pickerModels = (instance: ProviderInstance, catalog: Catalog | undefined) => {
  const visible = modelEntries(instance.models, catalog).filter((entry) => !entry.isHidden)
  return [...visible.filter((entry) => entry.isFavorite), ...visible.filter((entry) => !entry.isFavorite)].map(
    (entry) => entry.model
  )
}

export const moveModel = (prefs: ModelPrefs, entries: ReadonlyArray<ModelEntry>, id: string, by: -1 | 1) => {
  const order = entries.map((entry) => entry.model.id)
  const index = order.indexOf(id)
  const target = index + by
  if (index === -1 || target < 0 || target >= order.length) return prefs
  ;[order[index], order[target]] = [order[target] ?? id, id]
  return { ...prefs, order }
}

const toggled = (list: ReadonlyArray<string>, id: string) =>
  list.includes(id) ? list.filter((entry) => entry !== id) : [...list, id]

export const toggleFavoritePref = (prefs: ModelPrefs, id: string): ModelPrefs => ({
  ...prefs,
  favorites: toggled(prefs.favorites, id)
})

export const toggleHiddenPref = (prefs: ModelPrefs, id: string): ModelPrefs => ({
  ...prefs,
  hidden: toggled(prefs.hidden, id)
})

export const pickerRows = (
  tab: PickerTab,
  instances: ReadonlyArray<ProviderInstance>,
  catalogs: Record<string, Catalog>,
  needsNewThread: (instance: ProviderInstance) => boolean
): Array<PickerRow> => {
  const row = (instance: ProviderInstance, model: CatalogModel): PickerRow => ({
    key: favoriteKey(instance.id, model.id),
    instance,
    model,
    needsNewThread: needsNewThread(instance)
  })
  if (tab.kind === 'instance') {
    const instance = instances.find((entry) => entry.id === tab.instanceId)
    return instance ? pickerModels(instance, catalogs[instance.id]).map((model) => row(instance, model)) : []
  }
  return instances.flatMap((instance) => {
    const models = modelEntries(instance.models, catalogs[instance.id])
    return instance.models.favorites.flatMap((id) => {
      const entry = models.find((candidate) => candidate.model.id === id)
      if (entry?.isHidden) return []
      return [row(instance, entry?.model ?? customModel(id, id))]
    })
  })
}

export const choiceForModel = (
  current: ModelChoice,
  instance: ProviderInstance,
  model: CatalogModel,
  catalog: Catalog | undefined
): ModelChoice => ({
  instanceId: instance.id,
  model: model.id,
  effort: current.effort !== null && model.efforts.includes(current.effort) ? current.effort : null,
  fast: current.fast && model.supportsFast && !catalog?.fastUnavailable,
  ultracode: current.ultracode && instance.kind === 'claude',
  access: current.access
})

export const fastBlocker = (model: CatalogModel | undefined, catalog: Catalog | undefined, isDefault: boolean) => {
  if (catalog?.fastUnavailable) return catalog.fastUnavailable
  if (isDefault) return t`Pick a model to use fast mode.`
  if (!model) return t`Fast mode is unknown until the model list loads.`
  if (model.supportsFast) return null
  const name = model.displayName
  return t`${name} has no fast mode.`
}

export const providerLabel = (provider: AgentKind) =>
  PROVIDERS.find((entry) => entry.id === provider)?.label ?? provider

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)

export const effortLabel = (effort: string) => {
  const label = EFFORT_LABELS[effort]
  return label ? translate(label) : capitalize(effort)
}

export const choiceLabel = (choice: ModelChoice | null, models: ReadonlyArray<CatalogModel> | undefined) => {
  if (!choice) return t`Choose a model`
  const { model, effort } = choice
  const name =
    model === null ? t`Default` : (models?.find((entry) => entry.id === model)?.displayName ?? capitalize(model))
  return effort ? `${name} ${effortLabel(effort)}` : name
}

export const instanceSummary = (instance: ProviderInstance, status: ProviderInstanceStatus | undefined) =>
  [status?.email ?? instance.displayName, status?.plan ?? null].filter((part) => part !== null).join(' · ')

const ollamaStatusLine = (status: ProviderInstanceStatus, ollama: OllamaStatus) => {
  if (status.state === 'disabled') return t`Disabled`
  if (status.state === 'notInstalled')
    return ollama.setup === 'notInstalled' ? t`Ollama is not installed` : t`Claude Code is not installed`
  switch (ollama.setup) {
    case 'notInstalled':
    case 'notRunning':
      return t`Server not running`
    case 'noModels':
      return t`No models pulled`
    case 'ready': {
      const { models } = ollama
      return plural(models, { one: 'Ready · # model', other: 'Ready · # models' })
    }
  }
}

export const statusLine = (status: ProviderInstanceStatus | undefined) => {
  if (!status) return t`Checking…`
  if (status.ollama) return ollamaStatusLine(status, status.ollama)
  switch (status.state) {
    case 'authenticated': {
      const { plan } = status
      return plan ? t`Authenticated · ${plan}` : t`Authenticated`
    }
    case 'notSignedIn':
      return t`Not signed in`
    case 'notInstalled':
      return t`Not installed`
    case 'disabled':
      return t`Disabled`
  }
}

export const instanceBadges = (instances: ReadonlyArray<ProviderInstance>) => {
  const badges: Record<string, string> = {}
  for (const provider of PROVIDERS) {
    const own = instances.filter((instance) => instance.kind === provider.id)
    const initial = (instance: ProviderInstance) => (instance.displayName.match(/[a-z0-9]/i)?.[0] ?? '?').toUpperCase()
    const unique = new Set(own.map(initial)).size === own.length
    own.forEach((instance, index) => {
      badges[instance.id] = own.length === 1 ? '' : unique ? initial(instance) : String(index + 1)
    })
  }
  return badges
}

export const suggestedConfigDir = (kind: AgentKind, instances: ReadonlyArray<ProviderInstance>) => {
  const taken = new Set(instances.map((instance) => instance.configDir))
  const stem = SECOND_FOLDER_STEM[kind]
  let n = instances.filter((instance) => instance.kind === kind).length + 1
  while (taken.has(`${stem}-${n}`)) n += 1
  return `${stem}-${n}`
}

// Whitespace separates arguments; quotes group one with spaces in it.
export const parseArgs = (text: string) =>
  [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((match) => match[1] ?? match[2] ?? match[3] ?? '')

export const formatArgs = (args: ReadonlyArray<string>) =>
  args.map((arg) => (/\s/.test(arg) || arg === '' ? `"${arg}"` : arg)).join(' ')

export const windowTitle = (window: UsageWindow) => {
  switch (window.kind) {
    case 'fiveHour':
      return t`5-hour`
    case 'weekly':
      return t`Weekly`
    case 'weeklyModel': {
      const { label } = window
      return t`Weekly · ${label}`
    }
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

export const percentLeft = (window: UsageWindow) => Math.round(Math.min(1, Math.max(0, 1 - window.usedFraction)) * 100)

export const formatDuration = (ms: number) => {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 1) return t`now`
  if (minutes < 60) return t`${minutes}m`
  const hours = Math.floor(minutes / 60)
  const restMinutes = minutes % 60
  if (hours < 24) return restMinutes === 0 ? t`${hours}h` : t`${hours}h ${restMinutes}m`
  const days = Math.floor(hours / 24)
  const restHours = hours % 24
  return restHours === 0 ? t`${days}d` : t`${days}d ${restHours}h`
}

export const formatAge = (fetchedAt: number, now: number) => {
  const ms = now - fetchedAt
  const duration = formatDuration(ms)
  return ms < 60_000 ? t`just now` : t`${duration} ago`
}

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const stringOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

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
const parseUsage = (raw: unknown): InstanceUsage | null => {
  if (!isRecord(raw) || !Array.isArray(raw.windows)) return null
  const status = SAVED_STATUSES.find((saved) => saved === raw.status) ?? 'stale'
  return {
    windows: raw.windows.map(parseWindow).filter((window) => window !== null),
    fetchedAt: typeof raw.fetchedAt === 'number' ? raw.fetchedAt : null,
    status
  }
}

// Choices saved before provider instances name the instance `accountId`; migrated instances kept those ids.
export const parseChoice = (raw: unknown): ModelChoice | null => {
  if (!isRecord(raw)) return null
  const access = parseAccess(raw.access)
  const instanceId = stringOrNull(raw.instanceId) ?? stringOrNull(raw.accountId)
  if (instanceId === null || access === null) return null
  return {
    instanceId,
    model: stringOrNull(raw.model),
    effort: stringOrNull(raw.effort),
    fast: raw.fast === true,
    ultracode: raw.ultracode === true,
    access
  }
}

export const parseProvidersSnapshot = (raw: unknown): ProvidersSnapshot | null => {
  if (!isRecord(raw)) return null
  const usage: Record<string, InstanceUsage> = {}
  if (isRecord(raw.usage)) {
    for (const [id, value] of Object.entries(raw.usage)) {
      const parsed = parseUsage(value)
      if (parsed) usage[id] = parsed
    }
  }
  return { usage, lastChoice: parseChoice(raw.lastChoice) }
}

export const resizeIcon = async (file: Blob): Promise<string> => {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = CUSTOM_ICON_PX
  canvas.height = CUSTOM_ICON_PX
  const context = canvas.getContext('2d')
  if (!context) throw new Error('No 2D canvas')
  const scale = Math.min(CUSTOM_ICON_PX / bitmap.width, CUSTOM_ICON_PX / bitmap.height)
  const width = bitmap.width * scale
  const height = bitmap.height * scale
  context.drawImage(bitmap, (CUSTOM_ICON_PX - width) / 2, (CUSTOM_ICON_PX - height) / 2, width, height)
  bitmap.close()
  return canvas.toDataURL('image/png')
}

export const installMethodLine = (method: CliInstallMethod) => {
  switch (method.type) {
    case 'homebrew': {
      const { name } = method
      return method.cask ? t`Installed with Homebrew as the ${name} cask.` : t`Installed with Homebrew as ${name}.`
    }
    case 'npm':
      return t`Installed globally with npm.`
    case 'pnpm':
      return t`Installed globally with pnpm.`
    case 'bun':
      return t`Installed globally with Bun.`
    case 'claudeNative':
      return t`Installed with Claude Code’s native installer, which also updates on its own.`
    case 'uv':
      return t`Installed as a uv tool.`
    case 'unknown':
      return t`Mood Code could not tell how this was installed.`
  }
}
