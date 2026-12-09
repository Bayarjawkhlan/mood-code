import { t } from '@lingui/core/macro'
import type { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { forgetIconTheme } from '@/features/files/icon-themes'
import { forgetMissingFormatters } from '@/features/formatter/utils'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { openPage } from '@/features/shell/utils'
import { commandTabKey, openCommandTab } from '@/features/terminal/utils'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { i18n } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { PluginInfo } from '@/lib/ipc'
import { saveStateNow } from '@/lib/persist'
import { MATERIAL_ICON_THEME } from './constants'
import { isComingSoon, isOutdated, outdatedTools, splitUpdate, toolsToDownload, toolsToRun } from './filter'
import { usePlugins, withAdopted } from './store'

type Navigate = ReturnType<typeof useNavigate>

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const downloadKey = (pluginId: string, toolId: string) => `${pluginId}/${toolId}`

export const formatSize = (bytes: number) => {
  const size = new Intl.NumberFormat(i18n.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    bytes / 1_000_000
  )
  return t`${size} MB`
}

let catalogLoad: Promise<void> | null = null

export const loadCatalog = () => {
  catalogLoad ??= ipc
    .pluginsCatalog()
    .then((catalog) => usePlugins.getState().setCatalog(catalog))
    .catch((error: unknown) => {
      catalogLoad = null
      console.error('Could not read the plugin catalog', error)
    })
  return catalogLoad
}

export const refreshStatuses = async (ids?: Array<string>) => {
  await loadCatalog()
  const catalog = usePlugins.getState().catalog ?? []
  const wanted = ids ?? catalog.filter((plugin) => !isComingSoon(plugin)).map((plugin) => plugin.id)
  try {
    usePlugins.getState().setStatuses(await ipc.pluginsStatus(wanted))
  } catch (error) {
    console.error('Could not check plugins', error)
  }
}

export const scanLanguages = async () => {
  const roots = localProjects(useWorkspace.getState().projects)
    .filter((project) => project.archived !== true)
    .map((project) => project.path)
  try {
    usePlugins.getState().setLanguages(await ipc.pluginsLanguages(roots))
  } catch (error) {
    console.error('Could not scan projects for languages', error)
  }
}

// Downloads made before plugins move into their plugin's folder once; their plugins become installed. The files have
// already moved, so the state is written at once: a quit inside the save debounce would lose the installed marks.
export const adoptDownloads = async () => {
  const adopted = await ipc.pluginsAdopt().catch((error: unknown) => {
    console.error('Could not move earlier downloads into plugins', error)
    return []
  })
  if (adopted.length === 0) return
  const { installed, declined } = usePlugins.getState()
  usePlugins.setState(withAdopted({ installed, declined }, adopted))
  await saveStateNow().catch((error: unknown) => console.error('Could not save state', error))
}

export const installTool = async (plugin: PluginInfo, toolId: string) => {
  const { setDownload, setToolStatus } = usePlugins.getState()
  const key = downloadKey(plugin.id, toolId)
  const name = plugin.tools.find((tool) => tool.id === toolId)?.name ?? toolId
  setDownload(key, { status: 'downloading', progress: null })
  try {
    const status = await ipc.pluginToolInstall(plugin.id, toolId, (progress) =>
      setDownload(key, { status: 'downloading', progress })
    )
    setDownload(key, null)
    setToolStatus(plugin.id, status)
    forgetMissingFormatters()
    if (plugin.category === 'iconTheme') forgetIconTheme(plugin.id)
    return true
  } catch (error) {
    setDownload(key, { status: 'failed', message: errorText(error) })
    toast.error(t`Could not install ${name}`, { description: errorText(error) })
    return false
  }
}

export const installPlugin = async (plugin: PluginInfo, chosen: Array<string>) => {
  const { setInstalled, openToolchain } = usePlugins.getState()
  setInstalled(plugin.id, { tools: chosen })
  const status = usePlugins.getState().statuses[plugin.id]
  const downloads = toolsToDownload(plugin, chosen, status)
  const commands = toolsToRun(plugin, chosen, status)
  const results = []
  for (const tool of downloads) results.push(await installTool(plugin, tool.id))
  await refreshStatuses([plugin.id])
  if (commands.length > 0) openToolchain({ pluginId: plugin.id, toolIds: commands.map((tool) => tool.id) })
  const { name } = plugin
  if (results.every(Boolean) && commands.length === 0) toast.success(t`${name} plugin is installed`)
}

export const addTool = async (plugin: PluginInfo, toolId: string) => {
  const { installed, setInstalled, openToolchain } = usePlugins.getState()
  const tools = installed[plugin.id]?.tools ?? []
  setInstalled(plugin.id, { tools: tools.includes(toolId) ? tools : [...tools, toolId] })
  const status = usePlugins.getState().statuses[plugin.id]
  if (toolsToDownload(plugin, [toolId], status).length > 0) await installTool(plugin, toolId)
  else if (toolsToRun(plugin, [toolId], status).length > 0) openToolchain({ pluginId: plugin.id, toolIds: [toolId] })
  await refreshStatuses([plugin.id])
}

export const removeTool = async (plugin: PluginInfo, toolId: string) => {
  const { installed, setInstalled, statuses, setToolStatus } = usePlugins.getState()
  const tools = installed[plugin.id]?.tools ?? []
  setInstalled(plugin.id, { tools: tools.filter((id) => id !== toolId) })
  const found = statuses[plugin.id]?.tools.find((tool) => tool.id === toolId)?.found
  if (found?.type !== 'managed') return
  try {
    setToolStatus(plugin.id, await ipc.pluginToolRemove(plugin.id, toolId))
  } catch (error) {
    const name = plugin.tools.find((tool) => tool.id === toolId)?.name ?? toolId
    toast.error(t`Could not remove ${name}`, { description: errorText(error) })
  }
}

export const removePlugin = async (plugin: PluginInfo) => {
  const { name } = plugin
  const settings = useSettings.getState()
  if (settings.iconTheme === plugin.id) settings.update({ iconTheme: MATERIAL_ICON_THEME })
  try {
    await ipc.pluginRemove(plugin.id)
    usePlugins.getState().setInstalled(plugin.id, null)
    if (plugin.category === 'iconTheme') forgetIconTheme(plugin.id)
    toast(t`Removed the ${name} plugin`)
  } catch (error) {
    toast.error(t`Could not remove ${name}`, { description: errorText(error) })
  }
  await refreshStatuses([plugin.id])
}

export const updatePlugin = async (plugin: PluginInfo) => {
  const { installed, statuses, openToolchain } = usePlugins.getState()
  const { downloads, commands } = splitUpdate(outdatedTools(plugin, installed[plugin.id], statuses[plugin.id]))
  if (commands.length > 0) openToolchain({ pluginId: plugin.id, toolIds: commands.map((tool) => tool.id) })
  for (const tool of downloads) await installTool(plugin, tool.id)
  if (downloads.length > 0) await refreshStatuses([plugin.id])
}

const runInTerminal = (title: string, commands: Array<string>, navigate: Navigate, onDone: () => void) => {
  let hasRun = false
  void ipc.homeDir().then((home) => {
    openCommandTab(title, home, commandTabKey(), `${commands.join('\r')}\r`, (activity) => {
      if (activity === 'running') hasRun = true
      if ((activity === 'idle' && hasRun) || activity === 'exited') {
        forgetMissingFormatters()
        onDone()
      }
    })
    openPage('workspace', navigate)
    useLayout.getState().setTerminalOpen(true)
  })
}

// The tab is re-checked when its shell is back at the prompt; the probe, not the exit code, says what got installed.
export const runToolchain = (plugin: PluginInfo, toolIds: Array<string>, navigate: Navigate) => {
  const commands = plugin.tools.filter((tool) => toolIds.includes(tool.id)).flatMap((tool) => tool.commands)
  const { name } = plugin
  runInTerminal(t`Install ${name} plugin`, commands, navigate, () => {
    void refreshStatuses([plugin.id]).then(() => {
      const status = usePlugins.getState().statuses[plugin.id]
      const ran = plugin.tools.filter((tool) => toolIds.includes(tool.id))
      const foundOf = (toolId: string) => status?.tools.find((item) => item.id === toolId)?.found
      const missing = ran.filter((tool) => foundOf(tool.id)?.type === 'missing')
      const old = ran.filter((tool) => isOutdated(foundOf(tool.id)))
      const names = missing.map((tool) => tool.name).join(', ')
      const oldNames = old.map((tool) => tool.name).join(', ')
      if (missing.length > 0) toast.error(t`Still missing after the install commands: ${names}`)
      else if (old.length > 0) toast.error(t`Still an older version after the install commands: ${oldNames}`)
      else toast.success(t`${name} plugin is installed`)
    })
  })
}

export const runCommand = (title: string, command: string, navigate: Navigate, pluginId: string) =>
  runInTerminal(title, [command], navigate, () => void refreshStatuses([pluginId]))

const isFindKey = (event: KeyboardEvent) =>
  event.code === 'KeyF' && event.metaKey && !event.shiftKey && !event.altKey && !event.ctrlKey

// ⌘F belongs to the editor's find elsewhere; on the Plugins page it focuses the search, unless a dialog is open.
export const watchFindKey = (input: () => HTMLInputElement | null) => {
  const handleKeyDown = (event: KeyboardEvent) => {
    const { detailId, pickerId, removeId, toolchain } = usePlugins.getState()
    const isDialogOpen = detailId !== null || pickerId !== null || removeId !== null || toolchain !== null
    if (!isFindKey(event) || isDialogOpen) return
    event.preventDefault()
    input()?.focus()
    input()?.select()
  }
  window.addEventListener('keydown', handleKeyDown)
  return () => window.removeEventListener('keydown', handleKeyDown)
}
