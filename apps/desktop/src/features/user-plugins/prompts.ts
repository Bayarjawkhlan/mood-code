import { useMemo } from 'react'
import type { ComposerCommand } from '@/features/composer/types'
import { ipc } from '@/lib/ipc'
import { prompts } from './contributions'
import { useUserPlugins } from './store'

export const pluginEntries = (plugins: Parameters<typeof prompts>[0]): Array<ComposerCommand> =>
  prompts(plugins).map(({ pluginId, pluginName, prompt }) => ({
    name: `${pluginId}:${prompt.id}`,
    description: `${prompt.title} · ${pluginName}`,
    insert: () => ipc.userPluginPrompt(pluginId, prompt.id)
  }))

export const usePluginPrompts = (): Array<ComposerCommand> => {
  const plugins = useUserPlugins((state) => state.plugins)
  return useMemo(() => pluginEntries(plugins), [plugins])
}
