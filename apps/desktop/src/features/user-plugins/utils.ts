import { t } from '@lingui/core/macro'
import { open } from '@tauri-apps/plugin-dialog'
import { toast } from 'sonner'
import { insertIntoComposer } from '@/features/composer/utils'
import { forgetIconTheme } from '@/features/files/icon-themes'
import { MATERIAL_ICON_THEME } from '@/features/plugins/constants'
import { DEFAULT_SETTINGS, useSettings } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { useLayout } from '@/features/shell/store'
import { registerCommands, useShortcuts } from '@/features/shortcuts/store'
import type { UserTheme } from '@/features/themes/types'
import { themesFromPackage } from '@/features/themes/utils'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import type { PluginReview, PluginTemplate, UserPlugin } from '@/lib/ipc'
import { isIdeWindow } from '@/lib/window'
import { buildCommands } from './commands'
import type { TakenKey } from './commands'
import {
  commandEntries,
  iconThemes,
  keptThemes,
  parseProblems,
  replacedItem,
  themeRefs,
  toolTabId
} from './contributions'
import type { PluginCommandEntry, PluginThemeRef } from './contributions'
import { askToOpenLink } from './host'
import { useUserPlugins } from './store'
import type { CreatedPlugin } from './types'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const report = (title: string, error: unknown) => toast.error(title, { description: errorText(error) })

// The folder on this computer that is open, or null on a remote environment.
const openRoot = () => {
  const { activeProjectKey, projects, threads } = useWorkspace.getState()
  if (activeProjectKey === null) return null
  const project = projects.find((item) => item.id === activeProjectKey)
  if (project) return project.environmentId === undefined ? project.path : null
  return threads.some((thread) => thread.worktree?.path === activeProjectKey || thread.scratchPath === activeProjectKey)
    ? activeProjectKey
    : null
}

const runPluginProgram = async ({ plugin, command }: PluginCommandEntry) => {
  const { title } = command
  const id = toast.loading(t`${title} is running`)
  try {
    const result = await ipc.userPluginRun(plugin.id, command.id, openRoot())
    useUserPlugins.getState().showRun({ title, ...result })
  } catch (error) {
    report(t`Could not run ${title}`, error)
  } finally {
    toast.dismiss(id)
  }
}

const insertPluginPrompt = async (pluginId: string, promptId: string) => {
  try {
    const text = await ipc.userPluginPrompt(pluginId, promptId)
    if (!insertIntoComposer(text)) toast(t`Open a thread first. The prompt goes into its message box.`)
  } catch (error) {
    report(t`Could not read the prompt`, error)
  }
}

const runCommand = (entry: PluginCommandEntry) => {
  const { plugin, command } = entry
  const { action } = command
  switch (action.type) {
    case 'openTool':
      useLayout.getState().showRightSidebar(toolTabId(plugin.id, action.tool))
      return
    case 'insertPrompt':
      void insertPluginPrompt(plugin.id, action.prompt)
      return
    case 'runProgram':
      void runPluginProgram(entry)
      return
    case 'openUrl': {
      const { url } = action
      try {
        askToOpenLink(plugin, url, new URL(url).host)
      } catch (error) {
        report(t`Could not open the link`, error)
      }
    }
  }
}

let registered: Array<string> = []
let takenKeys: Record<string, TakenKey> = {}

export const takenKeyOf = (commandId: string) => takenKeys[commandId] ?? null

const syncCommands = (plugins: ReadonlyArray<UserPlugin>) => {
  const { unregister } = useShortcuts.getState()
  unregister(registered)
  const { commands, overrides } = useShortcuts.getState()
  const built = buildCommands(commandEntries(plugins), { commands: Object.values(commands), overrides }, runCommand)
  registerCommands(built.commands)
  registered = built.commands.map((command) => command.id)
  takenKeys = built.taken
}

const loadTheme = async ({ id, plugin, theme }: PluginThemeRef): Promise<UserTheme | null> => {
  try {
    const { drafts, failures } = themesFromPackage({
      id: plugin.id,
      displayName: theme.title,
      version: plugin.manifest.version,
      themes: [{ label: theme.title, uiTheme: theme.kind === 'dark' ? 'vs-dark' : 'vs', path: theme.path }],
      files: await ipc.userPluginTheme(plugin.id, theme.id)
    })
    if (failures[0]) throw new Error(failures[0])
    const draft = drafts[0]
    return draft ? { ...draft, id, origin: plugin.name, collection: null } : null
  } catch (error) {
    console.error(`Could not read the theme ${theme.title} of ${plugin.name}`, error)
    return null
  }
}

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// Only the main window writes these settings; an IDE window gets them with every other setting.
const syncThemes = async (plugins: ReadonlyArray<UserPlugin>, isCurrent: () => boolean) => {
  const refs = themeRefs(plugins)
  const loaded = await Promise.all(refs.map(loadTheme))
  if (!isCurrent()) return
  const { theme, iconTheme, pluginThemes: saved, update } = useSettings.getState()
  const fresh = refs.flatMap((ref, index) => loaded[index] ?? saved.find((item) => item.id === ref.id) ?? [])
  const pluginThemes = [...fresh, ...keptThemes(saved, plugins)]
  const themeIds = pluginThemes.map((item) => item.id)
  const iconIds = iconThemes(plugins).map((item) => item.id)
  const nextTheme = replacedItem(theme, themeIds, plugins, DEFAULT_SETTINGS.theme)
  const nextIcons = replacedItem(iconTheme, iconIds, plugins, MATERIAL_ICON_THEME)
  const patch: Partial<Settings> = {
    ...(isSame(saved, pluginThemes) ? {} : { pluginThemes }),
    ...(nextTheme === null ? {} : { theme: nextTheme }),
    ...(nextIcons === null ? {} : { iconTheme: nextIcons })
  }
  if (Object.keys(patch).length > 0) update(patch)
}

let loads = 0

const loadUserPlugins = async () => {
  loads += 1
  const load = loads
  const isCurrent = () => load === loads
  try {
    const plugins = await ipc.userPluginsList()
    if (!isCurrent()) return
    const previous = useUserPlugins.getState().plugins ?? []
    useUserPlugins.getState().setPlugins(plugins)
    syncCommands(plugins)
    for (const { id } of iconThemes([...previous, ...plugins])) forgetIconTheme(id)
    if (!isIdeWindow) await syncThemes(plugins, isCurrent)
  } catch (error) {
    console.error('Could not read your plugins', error)
  }
}

export const watchUserPlugins = () => {
  void loadUserPlugins()
  const stop = ipc.onUserPluginsChanged(() => void loadUserPlugins())
  return () => void stop.then((unlisten) => unlisten())
}

const showInspectError = (error: unknown) =>
  useUserPlugins
    .getState()
    .showProblems({ title: t`This plugin cannot be added`, items: parseProblems(errorText(error)) })

export const addFromFolder = async () => {
  try {
    const path = await open({ directory: true, title: t`Pick the plugin’s folder` })
    if (path) useUserPlugins.getState().setReview(await ipc.userPluginInspectFolder(path))
  } catch (error) {
    showInspectError(error)
  }
}

export const inspectLink = async (link: string, signal: AbortSignal) => {
  const request = crypto.randomUUID()
  const handleAbort = () => void ipc.userPluginInspectCancel(request).catch(() => undefined)
  signal.addEventListener('abort', handleAbort, { once: true })
  try {
    const review = await ipc.userPluginInspectGit(link, request)
    if (signal.aborted) discardReview(review.token)
    else useUserPlugins.getState().setReview(review)
    return null
  } catch (error) {
    if (signal.aborted) return null
    const items = parseProblems(errorText(error))
    if (items.length === 1 && items[0]?.path === '') return items[0].message
    showInspectError(error)
    return null
  }
}

export const createPlugin = async (kind: PluginTemplate, name: string, parent: string) => {
  try {
    const created: CreatedPlugin = { ...(await ipc.userPluginCreate(kind, name, parent)), name }
    return { created, error: null }
  } catch (error) {
    return { created: null, error: errorText(error) }
  }
}

export const checkPlugin = async ({ id, name }: Pick<UserPlugin, 'id' | 'name'>) => {
  try {
    useUserPlugins.getState().showProblems({ title: name, items: await ipc.userPluginCheck(id) })
  } catch (error) {
    report(t`Could not check ${name}`, error)
  }
}

export const approveReview = async ({ token, isKnown, update, manifest: { name } }: PluginReview) => {
  try {
    await ipc.userPluginApprove(token)
    toast.success(update ? t`${name} is updated` : isKnown ? t`${name} is allowed` : t`${name} is added`)
    return true
  } catch (error) {
    report(t`Could not add ${name}`, error)
    return false
  }
}

export const discardReview = (token: string) => {
  ipc.userPluginDiscard(token).catch((error: unknown) => console.error('Could not drop the plugin review', error))
}

// The dialog itself, never a button in it: a stray Enter must not allow a plugin.
export const focusDialog = (event: Event) => {
  event.preventDefault()
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
}

export const reviewChanges = async ({ id, name }: UserPlugin) => {
  try {
    useUserPlugins.getState().setReview(await ipc.userPluginReview(id))
  } catch (error) {
    report(t`Could not read ${name}`, error)
  }
}

export const setPluginEnabled = async ({ id, name }: UserPlugin, enabled: boolean) => {
  try {
    await ipc.userPluginSetEnabled(id, enabled)
  } catch (error) {
    report(enabled ? t`Could not turn on ${name}` : t`Could not turn off ${name}`, error)
  }
}

export const reloadPlugin = async ({ id, name }: UserPlugin) => {
  try {
    await ipc.userPluginReload(id)
    toast(t`${name} is reloaded`)
  } catch (error) {
    report(t`Could not reload ${name}`, error)
  }
}

export const removeUserPlugin = async ({ id, name }: UserPlugin) => {
  try {
    await ipc.userPluginRemove(id)
    toast(t`Removed ${name}`)
  } catch (error) {
    report(t`Could not remove ${name}`, error)
  }
}

export const updateUserPlugin = async ({ id, name }: UserPlugin) => {
  const busy = toast.loading(t`Updating ${name}`)
  try {
    const review = await ipc.userPluginUpdate(id)
    if (review) useUserPlugins.getState().setReview(review)
    else toast.success(t`${name} is updated`)
  } catch (error) {
    report(t`Could not update ${name}`, error)
  } finally {
    toast.dismiss(busy)
  }
}

export const checkForUpdate = async (plugin: UserPlugin) => {
  const { id, name } = plugin
  const busy = toast.loading(t`Checking ${name} for updates`)
  try {
    const available = await ipc.userPluginCheckUpdate(id)
    const label = available?.label ?? ''
    if (available === null) toast(t`${name} is up to date`)
    else
      toast(t`${name} has a new version`, {
        description: label,
        action: { label: t`Update`, onClick: () => void updateUserPlugin(plugin) }
      })
  } catch (error) {
    report(t`Could not check ${name}`, error)
  } finally {
    toast.dismiss(busy)
  }
}
