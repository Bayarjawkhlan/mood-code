import { chosenByDefault, isComingSoon, toolsToDownload } from '@/features/plugins/filter'
import { DEFAULT_PLUGINS } from '@/features/plugins/store'
import type { DownloadState, InstalledPlugin, PluginsSnapshot } from '@/features/plugins/types'
import type { LanguageCount, PluginInfo, PluginStatus } from '@/lib/ipc'
import { COMMON_LANGUAGES } from './constants'
import type { LanguageState } from './types'

// The languages found in the folder, or the common ones while there are none.
export const offeredLanguages = (
  catalog: ReadonlyArray<PluginInfo>,
  found: ReadonlyArray<LanguageCount>
): { plugins: ReadonlyArray<PluginInfo>; isFromFolder: boolean } => {
  const pick = (ids: ReadonlyArray<string>) =>
    ids
      .map((id) => catalog.find((plugin) => plugin.id === id))
      .filter((plugin): plugin is PluginInfo => plugin !== undefined && !isComingSoon(plugin))
  const own = pick(found.map((count) => count.plugin))
  return own.length > 0
    ? { plugins: own, isFromFolder: true }
    : { plugins: pick(COMMON_LANGUAGES), isFromFolder: false }
}

type World = {
  installed: PluginsSnapshot['installed']
  statuses: Record<string, PluginStatus>
  downloads: Record<string, DownloadState>
  installing: ReadonlyArray<string>
}

export const languageState = (plugin: PluginInfo, world: World): LanguageState => {
  const downloads = plugin.tools.flatMap((tool) => world.downloads[`${plugin.id}/${tool.id}`] ?? [])
  const active = downloads.find((download) => download.status === 'downloading')
  if (active) {
    const { downloaded, total } = active.progress ?? { downloaded: 0, total: 0 }
    return { kind: 'downloading', percent: total > 0 ? Math.min(100, (downloaded / total) * 100) : 0 }
  }
  if (world.installing.includes(plugin.id)) return { kind: 'waiting' }
  const failed = downloads.find((download) => download.status === 'failed')
  if (failed) return { kind: 'failed', message: failed.message }
  const installed = world.installed[plugin.id]
  const status = world.statuses[plugin.id]
  if (!installed) return { kind: 'available' }
  // TypeScript counts as installed from the start, while its server is only fetched later.
  if (status === undefined) return { kind: plugin.id in DEFAULT_PLUGINS.installed ? 'available' : 'unknown' }
  return { kind: toolsToDownload(plugin, installed.tools, status).length > 0 ? 'available' : 'installed' }
}

// The tools somebody chose for a plugin they have stay the chosen ones.
export const toolsOf = (plugin: PluginInfo, installed: InstalledPlugin | undefined) =>
  installed?.tools ?? chosenByDefault(plugin)

export const plannedDownloads = (
  plugin: PluginInfo,
  installed: InstalledPlugin | undefined,
  status: PluginStatus | undefined
) => toolsToDownload(plugin, toolsOf(plugin, installed), status)

export const availableAmong = (catalog: ReadonlyArray<PluginInfo>, ids: ReadonlyArray<string>, world: World) =>
  catalog
    .filter((plugin) => ids.includes(plugin.id) && languageState(plugin, world).kind === 'available')
    .map((plugin) => plugin.id)
