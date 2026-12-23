import type { UserTheme } from '@/features/themes/types'
import type {
  AutomationWhen,
  PluginAutomationItem,
  PluginBotItem,
  PluginCommand,
  PluginFileItem,
  PluginManifest,
  PluginProblem,
  PluginStatusItem,
  PluginThemeItem,
  PluginTool,
  UserPlugin
} from '@/lib/ipc'

// Neither id can hold two dashes in a row, so `--` always splits them.
const PLUGIN_ITEM_ID = /^plugin-([a-z0-9]+(?:-[a-z0-9]+)*)--([a-z0-9]+(?:-[a-z0-9]+)*)$/

const itemId = (pluginId: string, id: string) => `plugin-${pluginId}--${id}`

export const parseItemId = (id: string) => {
  const match = PLUGIN_ITEM_ID.exec(id)
  return match?.[1] && match[2] ? { pluginId: match[1], id: match[2] } : null
}

export type ToolTabId = `plugin:${string}`

export const toolTabId = (pluginId: string, toolId: string): ToolTabId => `plugin:${pluginId}/${toolId}`

export const isToolTabId = (id: unknown): id is ToolTabId => typeof id === 'string' && id.startsWith('plugin:')

export type ActivePlugin = {
  id: string
  name: string
  revision: string
  stuckTools: Array<string>
  manifest: PluginManifest
}

// Off, held back and broken plugins add nothing anywhere.
export const activePlugins = (plugins: ReadonlyArray<UserPlugin> | null): Array<ActivePlugin> =>
  (plugins ?? []).flatMap(({ id, name, revision, stuckTools, enabled, health, manifest }) =>
    enabled && health === 'ready' && manifest ? [{ id, name, revision, stuckTools, manifest }] : []
  )

const collect =
  <Item, Result>(
    pick: (contributes: PluginManifest['contributes']) => ReadonlyArray<Item>,
    build: (plugin: ActivePlugin, item: Item) => Result
  ) =>
  (plugins: ReadonlyArray<UserPlugin> | null) =>
    activePlugins(plugins).flatMap((plugin) => pick(plugin.manifest.contributes).map((item) => build(plugin, item)))

export type ToolTab = { id: ToolTabId; plugin: ActivePlugin; tool: PluginTool }

export const toolTabs = collect(
  (contributes) => contributes.tools,
  (plugin, tool): ToolTab => ({ id: toolTabId(plugin.id, tool.id), plugin, tool })
)

export type PluginThemeRef = { id: string; plugin: ActivePlugin; theme: PluginThemeItem }

export const themeRefs = collect(
  (contributes) => contributes.themes,
  (plugin, theme): PluginThemeRef => ({ id: itemId(plugin.id, theme.id), plugin, theme })
)

export type PluginIconTheme = { id: string; name: string; pluginName: string }

export const iconThemes = collect(
  (contributes) => contributes.iconThemes,
  (plugin, theme): PluginIconTheme => ({ id: itemId(plugin.id, theme.id), name: theme.title, pluginName: plugin.name })
)

export type PluginPrompt = { pluginId: string; pluginName: string; prompt: PluginFileItem }

export const prompts = collect(
  (contributes) => contributes.prompts,
  (plugin, prompt): PluginPrompt => ({ pluginId: plugin.id, pluginName: plugin.name, prompt })
)

export type PluginBot = { key: string; pluginId: string; pluginName: string; template: PluginBotItem }

export const botTemplates = collect(
  (contributes) => contributes.botTemplates,
  (plugin, template): PluginBot => ({
    key: `${plugin.id}/${template.id}`,
    pluginId: plugin.id,
    pluginName: plugin.name,
    template
  })
)

export type PluginAutomation = {
  key: string
  pluginId: string
  pluginName: string
  // Another value means its instructions may have changed.
  revision: string
  template: PluginAutomationItem
  // Without a repository: the one who uses the template picks it.
  when: AutomationWhen
}

export const automationTemplates = collect(
  (contributes) => contributes.automationTemplates,
  (plugin, template): PluginAutomation => ({
    key: `${plugin.id}/${template.id}`,
    pluginId: plugin.id,
    pluginName: plugin.name,
    revision: plugin.revision,
    template,
    when: template.when.type === 'github' ? { ...template.when, repos: [], filters: [] } : template.when
  })
)

export type PluginStatus = { key: string; pluginId: string; pluginName: string; item: PluginStatusItem }

export const statusItems = collect(
  (contributes) => contributes.statusItems,
  (plugin, item): PluginStatus => ({
    key: `${plugin.id}/${item.id}`,
    pluginId: plugin.id,
    pluginName: plugin.name,
    item
  })
)

export const PLUGIN_SERVER_PREFIX = 'user:'

export type PluginServer = {
  id: string
  name: string
  languageId: string
  fileTypes: Array<string>
  // Another value means the running server is an old one.
  version: string
}

export const languageServers = collect(
  (contributes) => contributes.languageServers,
  (plugin, server): PluginServer => ({
    id: `${PLUGIN_SERVER_PREFIX}${plugin.id}/${server.id}`,
    name: server.title,
    languageId: server.languageId,
    fileTypes: server.fileTypes,
    version: `${plugin.revision}\n${server.command.join('\0')}`
  })
)

// The same rule as `matches` in formatter/custom.rs: an extension with its dot, or a whole file name.
export const matchesFileType = (fileTypes: ReadonlyArray<string>, path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  return fileTypes.some((entry) => {
    const type = entry
      .trim()
      .replace(/^\*(?=\.)/, '')
      .toLowerCase()
    return type.startsWith('.') ? name.length > type.length && name.endsWith(type) : type !== '' && name === type
  })
}

export const commandId = (pluginId: string, id: string) => `plugin.${pluginId}.${id}`

export type PluginCommandEntry = {
  id: string
  plugin: ActivePlugin
  command: PluginCommand
  // The key the manifest asks for.
  wanted: string | null
}

export const commandEntries = collect(
  (contributes) => contributes.commands,
  (plugin, command): PluginCommandEntry => ({
    id: commandId(plugin.id, command.id),
    plugin,
    command,
    wanted: plugin.manifest.contributes.keybindings.find((binding) => binding.command === command.id)?.key ?? null
  })
)

// A broken plugin keeps the colours it already had: a half-typed manifest must not flip the whole app's theme.
export const keptThemes = (saved: ReadonlyArray<UserTheme>, plugins: ReadonlyArray<UserPlugin>) => {
  const broken = new Set(plugins.filter((plugin) => plugin.enabled && plugin.health === 'broken').map(({ id }) => id))
  return saved.filter((theme) => broken.has(parseItemId(theme.id)?.pluginId ?? ''))
}

// Null keeps the choice; `fallback` replaces one whose plugin is off, held back or gone.
export const replacedItem = (
  chosen: string,
  available: ReadonlyArray<string>,
  plugins: ReadonlyArray<UserPlugin>,
  fallback: string
) => {
  const item = parseItemId(chosen)
  if (item === null || available.includes(chosen)) return null
  const plugin = plugins.find(({ id }) => id === item.pluginId)
  return plugin?.enabled && plugin.health === 'broken' ? null : fallback
}

export type SidebarTab<Id extends string> = { id: Id }

// A hidden tab still shows while it is open, so its button is there to leave it.
export const visibleTabs = <Tab extends SidebarTab<string>>(
  tabs: ReadonlyArray<Tab>,
  hidden: ReadonlyArray<string>,
  activeId: string
) => tabs.filter((tab) => !hidden.includes(tab.id) || tab.id === activeId)

// Rust sends every problem of a manifest in one error, one line each, led by its path when it has one.
export const parseProblems = (text: string): Array<PluginProblem> =>
  text.split('\n').map((line) => {
    const match = /^([\w$-]+(?:\[\d+\]|\.[\w$-]+)*): (.+)$/.exec(line)
    return match?.[1] && match[2] ? { path: match[1], message: match[2] } : { path: '', message: line }
  })

export const matchesPluginQuery = ({ id, name, manifest }: UserPlugin, query: string) => {
  const needle = query.trim().toLowerCase()
  return [id, name, manifest?.description ?? ''].some((text) => text.toLowerCase().includes(needle))
}
