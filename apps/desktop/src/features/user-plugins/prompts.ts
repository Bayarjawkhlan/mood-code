import { useMemo } from 'react'
import type { ComposerCommand } from '@/features/composer/types'
import { ipc } from '@/lib/ipc'
import { prompts } from './contributions'
import { useUserPlugins } from './store'

export const usePluginPrompts = (): Array<ComposerCommand> => {
  const plugins = useUserPlugins((state) => state.plugins)
  return useMemo(
    () =>
      prompts(plugins).map(({ pluginId, pluginName, prompt }) => ({
        name: `${pluginId}:${prompt.id}`,
        description: `${prompt.title} · ${pluginName}`,
        insert: () => ipc.userPluginPrompt(pluginId, prompt.id)
      })),
    [plugins]
  )
}
