import { useEffect, useMemo, useState } from 'react'
import { botTemplates } from '@/features/user-plugins/contributions'
import type { PluginBot } from '@/features/user-plugins/contributions'
import { useUserPlugins } from '@/features/user-plugins/store'
import { ipc } from '@/lib/ipc'
import type { Face, FoundPackage } from '@/lib/ipc'
import { faceFromName } from './faces'
import { errorText } from './setup'

export type LoadedBot = { found: FoundPackage } | { error: string }

export type PluginBotTemplate = PluginBot & { loaded: LoadedBot | null }

export const pluginBotFace = ({ template, loaded }: PluginBotTemplate): Face =>
  (loaded && 'found' in loaded ? loaded.found.package.face : null) ?? faceFromName(template.title)

export const usePluginBots = (): Array<PluginBotTemplate> => {
  const plugins = useUserPlugins((state) => state.plugins)
  const items = useMemo(() => botTemplates(plugins), [plugins])

  const [loaded, setLoaded] = useState<Readonly<Record<string, LoadedBot>>>({})

  useEffect(() => {
    let isCurrent = true
    const load = async ({ key, pluginId, template }: PluginBot) => {
      const result = await ipc.userPluginBot(pluginId, template.id).then(
        (found): LoadedBot => ({ found }),
        (error: unknown): LoadedBot => ({ error: errorText(error) })
      )
      if (isCurrent) setLoaded((before) => ({ ...before, [key]: result }))
    }
    for (const item of items) void load(item)
    return () => {
      isCurrent = false
    }
  }, [items])

  return useMemo(() => items.map((item) => ({ ...item, loaded: loaded[item.key] ?? null })), [items, loaded])
}
