import { PLUGIN_FORMATTERS } from '@/features/formatter/constants'
import type {
  LanguageCount,
  NeedStatus,
  PluginInfo,
  PluginStatus,
  PluginToolInfo,
  PluginToolStatus,
  ToolFound
} from '@/lib/ipc'
import type { InstalledPlugin, PluginFilters, PluginsSnapshot, ToolState } from './types'

// A wave-2 language becomes installable once every one of its tools can be installed.
export const isComingSoon = (plugin: PluginInfo) => plugin.tools.some((tool) => tool.kind === 'planned')

const isDownloaded = (tool: PluginToolInfo) => tool.kind === 'download' || tool.kind === 'npm'

const matchesQuery = (plugin: PluginInfo, query: string) => {
  const needle = query.trim().toLowerCase()
  if (needle === '') return true
  const haystack = [
    plugin.name,
    plugin.id,
    ...plugin.tools.map((tool) => tool.name),
    ...plugin.extensions.map((extension) => `.${extension}`),
    ...plugin.fileNames
  ]
  return haystack.some((text) => text.toLowerCase().includes(needle))
}

export const visiblePlugins = (
  catalog: ReadonlyArray<PluginInfo>,
  installed: PluginsSnapshot['installed'],
  filters: PluginFilters
) =>
  catalog
    .filter((plugin) => {
      if (filters.category === 'custom') return false
      if (filters.category === 'languages' && plugin.category !== 'language') return false
      if (filters.category === 'iconThemes' && plugin.category !== 'iconTheme') return false
      const isInstalled = plugin.id in installed
      if (filters.tab === 'installed' && !isInstalled) return false
      if (filters.tab === 'notInstalled' && isInstalled) return false
      return matchesQuery(plugin, filters.query)
    })
    .sort((a, b) => Number(isComingSoon(a)) - Number(isComingSoon(b)))

export const pluginForPath = (catalog: ReadonlyArray<PluginInfo>, path: string): PluginInfo | null => {
  const name = path.split(/[\\/]/).pop() ?? path
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : null
  return (
    catalog.find(
      (plugin) =>
        plugin.category === 'language' &&
        (plugin.fileNames.includes(name) || (extension !== null && plugin.extensions.includes(extension)))
    ) ?? null
  )
}

export const suggestedPlugins = (
  catalog: ReadonlyArray<PluginInfo>,
  languages: ReadonlyArray<LanguageCount>,
  installed: PluginsSnapshot['installed'],
  limit: number
) =>
  languages
    .map((count) => catalog.find((plugin) => plugin.id === count.plugin))
    .filter(
      (plugin): plugin is PluginInfo => plugin !== undefined && !isComingSoon(plugin) && !(plugin.id in installed)
    )
    .slice(0, limit)

export const toolState = (
  tool: PluginToolInfo,
  installed: InstalledPlugin | undefined,
  status: PluginToolStatus | undefined
): ToolState => {
  if (tool.kind === 'planned') return 'planned'
  if (installed && !installed.tools.includes(tool.id)) return 'leftOut'
  switch (status?.found.type) {
    case 'bundled':
      return 'bundled'
    case 'managed':
      return 'installed'
    case 'system':
      return 'found'
    case 'missing':
    case undefined:
      return 'missing'
  }
}

export const needOf = (tool: PluginToolInfo, status: PluginStatus | undefined): NeedStatus | null =>
  tool.needs === null ? null : (status?.needs.find((need) => need.needs === tool.needs) ?? null)

export const isNeedMissing = (tool: PluginToolInfo, status: PluginStatus | undefined) => {
  const need = needOf(tool, status)
  return need !== null && need.path === null
}

const foundOf = (status: PluginStatus | undefined, toolId: string) =>
  status?.tools.find((tool) => tool.id === toolId)?.found.type ?? 'missing'

// Everything that can be had on this computer; a tool without a size has no build for it.
export const chosenByDefault = (plugin: PluginInfo) =>
  plugin.tools.filter((tool) => tool.kind !== 'planned' && tool.size !== null).map((tool) => tool.id)

// Downloads the picker would start: chosen, fetched by Mood Code, and not already on this Mac.
export const toolsToDownload = (plugin: PluginInfo, chosen: ReadonlyArray<string>, status: PluginStatus | undefined) =>
  plugin.tools.filter(
    (tool) =>
      chosen.includes(tool.id) && isDownloaded(tool) && tool.size !== null && foundOf(status, tool.id) === 'missing'
  )

// Toolchain commands to confirm: chosen, missing, and with their language present.
export const toolsToRun = (plugin: PluginInfo, chosen: ReadonlyArray<string>, status: PluginStatus | undefined) =>
  plugin.tools.filter(
    (tool) =>
      chosen.includes(tool.id) &&
      tool.kind === 'toolchain' &&
      foundOf(status, tool.id) === 'missing' &&
      !isNeedMissing(tool, status)
  )

export const downloadSize = (tools: ReadonlyArray<PluginToolInfo>) =>
  tools.reduce((total, tool) => total + (tool.size ?? 0), 0)

export const pluginSize = (plugin: PluginInfo) => downloadSize(plugin.tools.filter(isDownloaded))

export const isOutdated = (found: ToolFound | undefined) =>
  (found?.type === 'managed' || found?.type === 'system') && found.outdated

export const outdatedTools = (
  plugin: PluginInfo,
  installed: InstalledPlugin | undefined,
  status: PluginStatus | undefined
) =>
  installed
    ? plugin.tools.filter(
        (tool) =>
          installed.tools.includes(tool.id) && isOutdated(status?.tools.find((item) => item.id === tool.id)?.found)
      )
    : []

// An update downloads Mood Code's own copies and runs the pinned commands of toolchain tools after a confirm.
export const splitUpdate = (tools: ReadonlyArray<PluginToolInfo>) => ({
  downloads: tools.filter(isDownloaded),
  commands: tools.filter((tool) => tool.kind === 'toolchain')
})

export const updateCount = (
  catalog: ReadonlyArray<PluginInfo>,
  installed: PluginsSnapshot['installed'],
  statuses: Record<string, PluginStatus>
) => catalog.filter((plugin) => outdatedTools(plugin, installed[plugin.id], statuses[plugin.id]).length > 0).length

// The nudge's plugin for a file: a language with an installable plugin that is not installed nor declined here.
export const nudgeFor = (
  catalog: ReadonlyArray<PluginInfo>,
  snapshot: PluginsSnapshot,
  projectId: string,
  path: string
) => {
  const plugin = pluginForPath(catalog, path)
  if (!plugin || isComingSoon(plugin) || plugin.id in snapshot.installed) return null
  return (snapshot.declined[projectId] ?? []).includes(plugin.id) ? null : plugin
}

// A plugin installed without its formatter leaves its file types unformatted; the user formats them another way.
export const leftOutFormatterPlugins = (installed: PluginsSnapshot['installed']) =>
  Object.entries(installed)
    .filter(([plugin, { tools }]) => {
      const formatter = PLUGIN_FORMATTERS[plugin]
      return formatter !== undefined && !tools.includes(formatter)
    })
    .map(([plugin]) => plugin)
