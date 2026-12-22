import { useMemo } from 'react'
import { useLayout } from '@/features/shell/store'
import { cn } from '@/lib/utils'
import { statusItems, toolTabId } from '../contributions'
import { useUserPlugins } from '../store'

export const PluginStatusItems = () => {
  const plugins = useUserPlugins((state) => state.plugins)
  const texts = useUserPlugins((state) => state.statusTexts)
  const showTab = useLayout((state) => state.showRightSidebar)
  const items = useMemo(() => statusItems(plugins), [plugins])

  return items.map(({ key, pluginId, pluginName, item }) => {
    const text = texts[key] ?? item.text
    const { tool } = item
    const className = 'flex shrink-0 items-center border-l border-line px-2 tabular-nums'
    if (text === '') return null
    return tool === null ? (
      <span key={key} title={pluginName} className={className}>
        {text}
      </span>
    ) : (
      <button
        key={key}
        type='button'
        title={pluginName}
        onClick={() => showTab(toolTabId(pluginId, tool))}
        className={cn(className, 'focus-ring hover:bg-raise hover:text-foreground')}
      >
        {text}
      </button>
    )
  })
}
