import { useLingui } from '@lingui/react/macro'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useLayout } from '@/features/shell/store'
import { cn } from '@/lib/utils'
import { EllipsisIcon } from 'lucide-react'
import { statusItems, toolTabId } from '../contributions'
import { fitCount } from '../fit'
import { useUserPlugins } from '../store'

const MENU_WIDTH = 28
const ITEM = 'flex max-w-36 shrink-0 items-center border-l border-line px-2 tabular-nums'

export const PluginStatusItems = () => {
  const { t } = useLingui()
  const plugins = useUserPlugins((state) => state.plugins)
  const texts = useUserPlugins((state) => state.statusTexts)
  const showTab = useLayout((state) => state.showRightSidebar)
  const boxRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const [{ total, fit }, setSize] = useState({ total: 0, fit: 0 })
  const items = useMemo(
    () =>
      statusItems(plugins).flatMap(({ key, pluginId, pluginName, item }) => {
        const text = texts[key] ?? item.text
        const { tool } = item
        const open = tool === null ? null : () => showTab(toolTabId(pluginId, tool))
        return text === '' ? [] : [{ key, text, pluginName, open }]
      }),
    [plugins, texts, showTab]
  )
  const hasItems = items.length > 0

  useLayoutEffect(() => {
    const box = boxRef.current
    const row = rowRef.current
    if (!box || !row) return
    const measure = () => {
      const widths = [...row.children].map((child) => child.getBoundingClientRect().width)
      const next = {
        total: Math.ceil(widths.reduce((sum, width) => sum + width, 0)),
        fit: fitCount(widths, box.getBoundingClientRect().width, MENU_WIDTH)
      }
      setSize((size) => (size.total === next.total && size.fit === next.fit ? size : next))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    observer.observe(row)
    measure()
    return () => observer.disconnect()
  }, [hasItems])

  if (!hasItems) return null
  const hidden = items.slice(fit)
  return (
    <div
      ref={boxRef}
      // The huge shrink factor makes plugin items give up their room before any of the app's own do.
      style={{ flex: `0 99999 ${total}px`, minWidth: MENU_WIDTH }}
      className='relative flex justify-end overflow-hidden'
    >
      <div ref={rowRef} aria-hidden className='invisible absolute flex w-max'>
        {items.map(({ key, text }) => (
          <span key={key} className={ITEM}>
            <span className='truncate'>{text}</span>
          </span>
        ))}
      </div>
      {items.slice(0, fit).map(({ key, text, pluginName, open }) =>
        open === null ? (
          <span key={key} title={`${pluginName}: ${text}`} className={ITEM}>
            <span className='truncate'>{text}</span>
          </span>
        ) : (
          <button
            key={key}
            type='button'
            title={`${pluginName}: ${text}`}
            onClick={open}
            className={cn(ITEM, 'focus-ring hover:bg-raise hover:text-foreground')}
          >
            <span className='truncate'>{text}</span>
          </button>
        )
      )}
      {hidden.length === 0 ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type='button'
              aria-label={t`More from plugins`}
              title={t`More from plugins`}
              style={{ width: MENU_WIDTH }}
              className='flex shrink-0 items-center justify-center border-l border-line focus-ring hover:bg-raise hover:text-foreground'
            >
              <EllipsisIcon className='size-3.5' />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end' className='w-72'>
            {hidden.map(({ key, text, pluginName, open }) => (
              <DropdownMenuItem key={key} disabled={open === null} onSelect={() => open?.()}>
                <span className='min-w-0 truncate'>{text}</span>
                <span className='min-w-12 flex-1 basis-0 truncate text-right text-xs text-muted-foreground'>
                  {pluginName}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
