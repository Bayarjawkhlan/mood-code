import type { DownloadProgress } from '@/lib/ipc'
import type { PLUGIN_CATEGORIES, PLUGIN_TABS } from './constants'

export type InstalledPlugin = { tools: Array<string> }

export type PluginsSnapshot = {
  // Plugin id to the tools the user included when installing.
  installed: Record<string, InstalledPlugin>
  // Project id to the plugins whose nudge was answered with Not now there.
  declined: Record<string, Array<string>>
}

export type PluginTab = (typeof PLUGIN_TABS)[number]['id']

export type PluginCategoryFilter = (typeof PLUGIN_CATEGORIES)[number]['id']

export type PluginFilters = { tab: PluginTab; category: PluginCategoryFilter | null; query: string }

export type DownloadState =
  | { status: 'downloading'; progress: DownloadProgress | null }
  | { status: 'failed'; message: string }

export type ToolState = 'bundled' | 'installed' | 'found' | 'missing' | 'leftOut' | 'planned'
