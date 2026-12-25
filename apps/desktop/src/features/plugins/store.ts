import { create } from 'zustand'
import { FORMATTER_CATALOG } from '@/features/formatter/constants'
import type { AdoptedTool, FormatterTool, LanguageCount, PluginInfo, PluginStatus, PluginToolStatus } from '@/lib/ipc'
import type { DownloadState, InstalledPlugin, PluginCategoryFilter, PluginTab, PluginsSnapshot } from './types'

// Every project had the TypeScript server and Prettier before plugins. Here, not in constants.ts, because tests
// cannot compile that file's Lingui macros.
export const DEFAULT_PLUGINS: PluginsSnapshot = {
  installed: { typescript: { tools: ['prettier', 'typescript-language-server'] } },
  declined: {}
}

// `onTab` hears which terminal tab the commands run in, when they are run.
type ToolchainRun = { pluginId: string; toolIds: Array<string>; onTab?: (tabId: string) => void }

type PluginsStore = PluginsSnapshot & {
  catalog: Array<PluginInfo> | null
  statuses: Record<string, PluginStatus>
  // Keyed `plugin/tool`.
  downloads: Record<string, DownloadState>
  languages: Array<LanguageCount>
  tab: PluginTab
  category: PluginCategoryFilter | null
  query: string
  detailId: string | null
  pickerId: string | null
  removeId: string | null
  toolchain: ToolchainRun | null
  setInstalled: (pluginId: string, plugin: InstalledPlugin | null) => void
  decline: (projectId: string, pluginId: string) => void
  resetDeclined: (projectId: string, pluginId: string | null) => void
  setCatalog: (catalog: Array<PluginInfo>) => void
  setStatuses: (statuses: Array<PluginStatus>) => void
  setToolStatus: (pluginId: string, status: PluginToolStatus) => void
  setDownload: (key: string, state: DownloadState | null) => void
  setLanguages: (languages: Array<LanguageCount>) => void
  setTab: (tab: PluginTab) => void
  setCategory: (category: PluginCategoryFilter | null) => void
  setQuery: (query: string) => void
  openDetail: (pluginId: string | null) => void
  openPicker: (pluginId: string | null) => void
  openRemove: (pluginId: string | null) => void
  openToolchain: (run: ToolchainRun | null) => void
}

export const usePlugins = create<PluginsStore>()((set) => ({
  ...DEFAULT_PLUGINS,
  catalog: null,
  statuses: {},
  downloads: {},
  languages: [],
  tab: 'all',
  category: null,
  query: '',
  detailId: null,
  pickerId: null,
  removeId: null,
  toolchain: null,
  setInstalled: (pluginId, plugin) =>
    set((state) => {
      const { [pluginId]: _previous, ...rest } = state.installed
      return { installed: plugin === null ? rest : { ...rest, [pluginId]: plugin } }
    }),
  decline: (projectId, pluginId) =>
    set((state) => {
      const ids = state.declined[projectId] ?? []
      return ids.includes(pluginId) ? state : { declined: { ...state.declined, [projectId]: [...ids, pluginId] } }
    }),
  resetDeclined: (projectId, pluginId) =>
    set((state) => {
      const { [projectId]: ids = [], ...rest } = state.declined
      const kept = pluginId === null ? [] : ids.filter((id) => id !== pluginId)
      return { declined: kept.length > 0 ? { ...rest, [projectId]: kept } : rest }
    }),
  setCatalog: (catalog) => set({ catalog }),
  setStatuses: (statuses) =>
    set((state) => ({
      statuses: { ...state.statuses, ...Object.fromEntries(statuses.map((status) => [status.id, status])) }
    })),
  setToolStatus: (pluginId, status) =>
    set((state) => {
      const current = state.statuses[pluginId]
      if (!current) return state
      const tools = current.tools.map((tool) => (tool.id === status.id ? status : tool))
      return { statuses: { ...state.statuses, [pluginId]: { ...current, tools } } }
    }),
  setDownload: (key, download) =>
    set((state) => {
      const { [key]: _previous, ...rest } = state.downloads
      return { downloads: download === null ? rest : { ...rest, [key]: download } }
    }),
  setLanguages: (languages) => set({ languages }),
  setTab: (tab) => set({ tab }),
  setCategory: (category) => set({ category }),
  setQuery: (query) => set({ query }),
  openDetail: (detailId) => set({ detailId }),
  openPicker: (pickerId) => set({ pickerId }),
  openRemove: (removeId) => set({ removeId }),
  openToolchain: (toolchain) => set({ toolchain })
}))

export const pluginsSnapshot = (): PluginsSnapshot => {
  const { installed, declined } = usePlugins.getState()
  return { installed, declined }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

const parseDeclined = (raw: unknown, map: (id: string) => string | undefined) => {
  const declined: PluginsSnapshot['declined'] = {}
  if (!isRecord(raw)) return declined
  for (const [projectId, ids] of Object.entries(raw)) {
    const known = [...new Set(strings(ids).flatMap((id) => map(id) ?? []))]
    if (known.length > 0) declined[projectId] = known
  }
  return declined
}

export const parsePluginsSnapshot = (raw: unknown): PluginsSnapshot | null => {
  if (!isRecord(raw) || !isRecord(raw.installed)) return null
  const installed: PluginsSnapshot['installed'] = {}
  for (const [id, plugin] of Object.entries(raw.installed)) {
    if (isRecord(plugin)) installed[id] = { tools: strings(plugin.tools) }
  }
  return { installed, declined: parseDeclined(raw.declined, (id) => id) }
}

// States saved before plugins kept "Not now" per formatter tool; each becomes its language plugin.
export const migrateFormatterState = (formatter: unknown): PluginsSnapshot => ({
  installed: { ...DEFAULT_PLUGINS.installed },
  declined: parseDeclined(isRecord(formatter) ? formatter.declined : undefined, (tool) =>
    tool in FORMATTER_CATALOG ? FORMATTER_CATALOG[tool as FormatterTool].plugin : undefined
  )
})

// A tool Mood Code had already downloaded makes its plugin installed, with that tool included.
export const withAdopted = (snapshot: PluginsSnapshot, adopted: ReadonlyArray<AdoptedTool>): PluginsSnapshot => {
  if (adopted.length === 0) return snapshot
  const installed = { ...snapshot.installed }
  for (const { plugin, tool } of adopted) {
    const tools = installed[plugin]?.tools ?? []
    installed[plugin] = { tools: tools.includes(tool) ? tools : [...tools, tool] }
  }
  return { ...snapshot, installed }
}

export const hydratePlugins = (plugins: unknown, formatter: unknown) => {
  usePlugins.setState(parsePluginsSnapshot(plugins) ?? migrateFormatterState(formatter))
}
