import { t } from '@lingui/core/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { toast } from 'sonner'
import { insertIntoComposer } from '@/features/composer/utils'
import { revealInFile } from '@/features/editor/utils'
import { useGit } from '@/features/git/store'
import { notifyFromPlugin } from '@/features/notifications/utils'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { customThemes, themeScheme, tokensOf } from '@/features/themes/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { ActiveLocation, Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { PluginHostReply } from '@/lib/ipc'
import { withSystemFont } from './bridge'
import type { FrameTheme } from './bridge'
import { toolTabId } from './contributions'
import { useUserPlugins } from './store'

export type HostPlugin = { id: string; name: string }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const frameTheme = (): FrameTheme => {
  const settings = useSettings.getState()
  const style = getComputedStyle(document.documentElement)
  const value = (name: string) => style.getPropertyValue(name).trim()
  return {
    kind: themeScheme(settings.theme, customThemes(settings)) === 'light' ? 'light' : 'dark',
    css: {
      ...tokensOf(settings.theme),
      '--radius': value('--radius'),
      '--font-sans': withSystemFont(value('--ui-font-family')),
      '--font-mono': withSystemFont(value('--code-font-family'))
    }
  }
}

const threadStatus = (thread: Thread) =>
  thread.turnStartedAt === null ? (thread.lastTurnStatus ?? 'idle') : ('running' as const)

export const frameContext = (location: ActiveLocation | null) => {
  const { threads, viewingThreadId } = useWorkspace.getState()
  const { root, status } = useGit.getState()
  const thread = threads.find((item) => item.id === viewingThreadId)
  const settings = useSettings.getState()
  return {
    project: location?.project?.name ?? null,
    branch: location?.branch ?? (location && root === location.root ? (status?.branch ?? null) : null),
    thread: thread ? { title: thread.title, status: threadStatus(thread) } : null,
    theme: themeScheme(settings.theme, customThemes(settings)) === 'light' ? 'light' : 'dark'
  }
}

const projectThreads = (location: ActiveLocation | null) =>
  useWorkspace
    .getState()
    .threads.filter((thread) => thread.projectId === (location?.project?.id ?? null) && thread.archivedAt === null)
    .map((thread) => ({ title: thread.title, status: threadStatus(thread), branch: thread.worktree?.branch ?? null }))

export const openPluginLink = async (plugin: HostPlugin, url: string, host: string, isAllowed: boolean) => {
  if (isAllowed) await openUrl(url)
  else useUserPlugins.getState().askForLink({ pluginId: plugin.id, pluginName: plugin.name, url, host })
}

const act = async (plugin: HostPlugin, location: ActiveLocation | null, reply: PluginHostReply): Promise<unknown> => {
  switch (reply.type) {
    case 'value':
      return JSON.parse(reply.json)
    case 'context':
      return frameContext(location)
    case 'threads':
      return projectThreads(location)
    case 'openFile':
      revealInFile(reply.path, { line: Math.max(1, reply.line ?? 1), column: 0, length: 0 })
      return null
    case 'openTool':
      useLayout.getState().showRightSidebar(toolTabId(plugin.id, reply.tool))
      return null
    case 'openUrl':
      await openPluginLink(plugin, reply.url, reply.host, reply.isAllowed)
      return null
    case 'setStatus':
      useUserPlugins.getState().setStatusText(`${plugin.id}/${reply.item}`, reply.text)
      return null
    case 'insertText':
      if (!insertIntoComposer(reply.text)) throw new Error(t`No message box is open.`)
      return null
    case 'notify':
      await notifyFromPlugin(plugin.name, reply.title, reply.body)
      return null
  }
}

// Rust decides whether the call may happen; this side only carries out what it allowed.
export const callHost = async (
  plugin: HostPlugin,
  location: ActiveLocation | null,
  call: string,
  args: string
): Promise<unknown> => {
  const root = location?.environmentId === undefined ? (location?.root ?? null) : null
  return act(plugin, location, await ipc.pluginHostCall(plugin.id, call, args, root))
}

export const allowLink = async (request: { pluginId: string; url: string; host: string }) => {
  try {
    await ipc.userPluginAllowHost(request.pluginId, request.host)
    await openUrl(request.url)
  } catch (error) {
    toast.error(t`Could not open the link`, { description: errorText(error) })
  }
}
