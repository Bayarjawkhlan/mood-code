import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { PluginContributes, PluginPermission } from '@/lib/ipc'

export const PERMISSION_LABELS: Record<PluginPermission, MessageDescriptor> = {
  'workspace:read': msg`Read the files of the open project, except .env files and private keys`,
  'workspace:write': msg`Create, change and delete files in the open project, also code you run later`,
  'git:read': msg`Read the project’s Git status, changes and history`,
  'threads:read': msg`See the titles and status of the project’s threads, but no messages`,
  'composer:write': msg`Put text in the message box, but never send it`,
  notifications: msg`Show notifications`
}

export const CONTRIBUTION_LABELS: ReadonlyArray<{ key: keyof PluginContributes; label: MessageDescriptor }> = [
  { key: 'tools', label: msg`Tools` },
  { key: 'themes', label: msg`Themes` },
  { key: 'iconThemes', label: msg`Icon themes` },
  { key: 'formatters', label: msg`Formatters` },
  { key: 'languageServers', label: msg`Language servers` },
  { key: 'commands', label: msg`Commands` },
  { key: 'statusItems', label: msg`Status items` },
  { key: 'prompts', label: msg`Prompts` },
  { key: 'botTemplates', label: msg`Bot templates` },
  { key: 'automationTemplates', label: msg`Automation templates` }
]

export const COMMAND_KIND_LABELS = {
  programs: msg`Program`,
  formatters: msg`Formatter`,
  languageServers: msg`Language server`
} as const
