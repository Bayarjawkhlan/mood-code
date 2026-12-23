import { plural, t } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { NOT_ON_REMOTE } from '@/features/environments/constants'
import { PluginNudge } from '@/features/plugins/components/plugin-nudge'
import { ProblemCount } from '@/features/problems/components/problem-count'
import { useProblems } from '@/features/problems/store'
import { useSettings } from '@/features/settings/store'
import { PanelToggles } from '@/features/shell/components/panel-toggles'
import { useLayout } from '@/features/shell/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ToolFrame } from '@/features/user-plugins/components/tool-frame'
import { ToolIcon } from '@/features/user-plugins/components/tool-icon'
import { isToolTabId, toolTabs, visibleTabs } from '@/features/user-plugins/contributions'
import type { ToolTab } from '@/features/user-plugins/contributions'
import { useUserPlugins } from '@/features/user-plugins/store'
import type { ActiveLocation } from '@/features/workspace/types'
import { useActiveLocation } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { isIdeWindow } from '@/lib/window'
import { ChevronsRightIcon } from 'lucide-react'
import { RIGHT_SIDEBAR_TABS } from '../constants'
import type { RightSidebarTabId } from '../types'
import { LocationPicker } from './location-picker'

type SidebarTabItem = {
  id: RightSidebarTabId
  label: string
  // The plugin a tool comes from.
  source: string | null
  icon: ReactNode
  command?: string
  tool: ToolTab | null
}

const tabId = (id: RightSidebarTabId) => `right-sidebar-tab-${id}`
const PANEL_ID = 'right-sidebar-panel'
// More tabs than this have no room for all their names in a sidebar of the usual width.
const MAX_NAMED_TABS = 4

const TabContent = ({ tab, location }: { tab: SidebarTabItem; location: ActiveLocation | null }) => {
  if (tab.tool) {
    return <ToolFrame key={`${tab.id}\n${tab.tool.plugin.revision}`} tab={tab.tool} location={location} />
  }
  const Content = (RIGHT_SIDEBAR_TABS.find((item) => item.id === tab.id) ?? RIGHT_SIDEBAR_TABS[0]).render
  return location ? (
    <Content location={location} />
  ) : (
    <Empty className='flex-1 justify-start gap-2 p-4 pt-8'>
      <EmptyHeader>
        <EmptyTitle className='text-[13px]'>
          <Trans>No project</Trans>
        </EmptyTitle>
        <EmptyDescription className='text-[12px]'>
          <Trans>Open a thread or pick a project above to see its files here.</Trans>
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

const problemsLabel = (label: string, errors: number, warnings: number) => {
  if (errors + warnings === 0) return label
  const errorText = plural(errors, { one: '# error', other: '# errors' })
  const warningText = plural(warnings, { one: '# warning', other: '# warnings' })
  return t`${label}: ${errorText}, ${warningText}`
}

type TabsMenuProps = {
  tabs: ReadonlyArray<SidebarTabItem>
  hidden: ReadonlyArray<string>
  onOpen: (id: RightSidebarTabId) => void
}

const TabsMenu = ({ tabs, hidden, onOpen }: TabsMenuProps) => {
  const { t } = useLingui()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type='button'
          aria-label={t`All tabs`}
          title={t`All tabs`}
          className='flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground focus-ring hover:bg-sidebar-accent hover:text-foreground'
        >
          <ChevronsRightIcon className='size-3.5' />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='w-72'>
        {tabs.map((tab) => (
          <DropdownMenuItem key={tab.id} onSelect={() => onOpen(tab.id)}>
            {tab.icon}
            <span title={tab.label} className='min-w-0 truncate'>
              {tab.label}
            </span>
            {hidden.includes(tab.id) ? (
              <span className='ml-auto shrink-0 text-xs text-muted-foreground'>
                <Trans>Hidden</Trans>
              </span>
            ) : tab.source === null ? null : (
              <span
                title={tab.source}
                className='min-w-12 flex-1 basis-0 truncate text-right text-xs text-muted-foreground'
              >
                {tab.source}
              </span>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export const RightSidebar = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const openTab = useLayout((state) => state.rightSidebarTab)
  const setTab = useLayout((state) => state.setRightSidebarTab)
  const plugins = useUserPlugins((state) => state.plugins)
  const hidden = useSettings((state) => state.hiddenTabs)
  const update = useSettings((state) => state.update)
  const location = useActiveLocation()
  const errors = useProblems((state) => (location ? (state.byRoot[location.root]?.errors ?? 0) : 0))
  const warnings = useProblems((state) => (location ? (state.byRoot[location.root]?.warnings ?? 0) : 0))
  const stripRef = useRef<HTMLDivElement>(null)
  const [hasOverflow, setHasOverflow] = useState(false)

  const tabs = useMemo(
    (): Array<SidebarTabItem> => [
      ...RIGHT_SIDEBAR_TABS.map((item) => ({
        id: item.id,
        label: translate(item.label),
        source: null,
        icon: <item.icon className='size-3.5 shrink-0' />,
        command: item.command,
        tool: null
      })),
      ...toolTabs(plugins).map((tab) => ({
        id: tab.id,
        label: tab.tool.title,
        source: tab.plugin.name,
        icon: (
          <ToolIcon
            pluginId={tab.plugin.id}
            icon={tab.tool.icon}
            revision={tab.plugin.revision}
            className='size-3.5 shrink-0'
          />
        ),
        tool: tab
      }))
    ],
    [plugins, translate]
  )
  const fallback = tabs.find((item) => !hidden.includes(item.id)) ?? tabs[0]
  const active = tabs.find((item) => item.id === openTab) ?? fallback
  const activeId = active?.id ?? 'files'
  const shown = visibleTabs(tabs, hidden, activeId)
  const shownKey = shown.map((item) => item.id).join('\n')

  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const measure = () => setHasOverflow(strip.scrollWidth > strip.clientWidth + 1)
    const observer = new ResizeObserver(measure)
    observer.observe(strip)
    measure()
    return () => observer.disconnect()
  }, [shownKey])

  useEffect(() => {
    document.getElementById(tabId(activeId))?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId, shownKey])

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const count = shown.length
    const index = shown.findIndex((item) => item.id === activeId)
    const moves: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1 + count,
      Home: 0,
      End: count - 1
    }
    const move = moves[event.key]
    const target = move === undefined ? undefined : shown[move % count]
    if (!target) return
    event.preventDefault()
    setTab(target.id)
    document.getElementById(tabId(target.id))?.focus()
  }

  const setShown = (id: RightSidebarTabId, isShown: boolean) => {
    const rest = hidden.filter((item) => item !== id)
    const next = isShown ? rest : [...rest, id]
    const nextShown = tabs.find((item) => !next.includes(item.id))
    if (!nextShown) return
    update({ hiddenTabs: next })
    if (!isShown && id === activeId) setTab(nextShown.id)
  }

  const handleOpen = (id: RightSidebarTabId) => {
    if (hidden.includes(id)) setShown(id, true)
    setTab(id)
  }

  const isRemote = location?.environmentId !== undefined
  // Only these reach another environment; the other tabs stay visible, dimmed, and say why.
  const isUnavailable = (id: RightSidebarTabId) => isRemote && !['files', 'search', 'outline'].includes(id)
  const tabLabel = (item: SidebarTabItem) => {
    const label = item.source === null ? item.label : `${item.label} · ${item.source}`
    return isUnavailable(item.id) ? `${label} · ${translate(NOT_ON_REMOTE)}` : label
  }
  const hasHidden = tabs.some((item) => hidden.includes(item.id))
  const isCrowded = shown.length > MAX_NAMED_TABS
  return (
    <aside
      aria-label={t`Project`}
      className='@container flex h-full min-w-0 flex-col bg-sidebar text-sidebar-foreground'
    >
      {/* Only an IDE window has no title row above the right sidebar. */}
      <div
        data-tauri-drag-region={isIdeWindow ? 'deep' : undefined}
        className='flex h-11 shrink-0 items-center gap-1 border-b border-line px-1.5'
      >
        <div
          ref={stripRef}
          role='tablist'
          aria-label={t`Project views`}
          className='flex min-w-0 flex-1 [scrollbar-width:none] items-center gap-0.5 overflow-x-auto'
        >
          {shown.map((item) => (
            <ContextMenu key={item.id}>
              <IconTooltip label={tabLabel(item)} command={item.command}>
                <ContextMenuTrigger asChild>
                  <button
                    type='button'
                    role='tab'
                    id={tabId(item.id)}
                    aria-selected={item.id === activeId}
                    aria-disabled={isUnavailable(item.id) || undefined}
                    aria-controls={PANEL_ID}
                    tabIndex={item.id === activeId ? 0 : -1}
                    onClick={() => setTab(item.id)}
                    onKeyDown={handleTabKeyDown}
                    aria-label={item.id === 'problems' ? problemsLabel(item.label, errors, warnings) : item.label}
                    className={cn(
                      'flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground focus-ring hover:bg-sidebar-accent hover:text-foreground',
                      item.id === activeId && 'bg-sidebar-accent text-foreground',
                      isUnavailable(item.id) && 'opacity-50'
                    )}
                  >
                    {item.icon}
                    <span
                      className={cn(
                        'hidden max-w-32 truncate',
                        isCrowded && item.id !== activeId ? '@[26rem]:inline' : '@[18rem]:inline'
                      )}
                    >
                      {item.label}
                    </span>
                    {item.id === 'problems' ? <ProblemCount errors={errors} warnings={warnings} /> : null}
                  </button>
                </ContextMenuTrigger>
              </IconTooltip>
              <ContextMenuContent>
                <ContextMenuItem disabled={shown.length < 2} onSelect={() => setShown(item.id, false)}>
                  <Trans>Hide {item.label}</Trans>
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          ))}
        </div>
        {hasOverflow || hasHidden || shown.length > RIGHT_SIDEBAR_TABS.length ? (
          <TabsMenu tabs={tabs} hidden={hidden} onOpen={handleOpen} />
        ) : null}
        <PanelToggles />
      </div>
      <div className='shrink-0 p-2'>
        <LocationPicker location={location} />
      </div>
      {location?.project && !isRemote ? <PluginNudge key={location.project.id} project={location.project} /> : null}
      <div role='tabpanel' id={PANEL_ID} aria-labelledby={tabId(activeId)} className='flex min-h-0 flex-1 flex-col'>
        {location && isUnavailable(activeId) ? (
          <Empty className='flex-1 justify-start gap-2 p-4 pt-8'>
            <EmptyHeader>
              <EmptyTitle className='text-[13px]'>{translate(NOT_ON_REMOTE)}</EmptyTitle>
              <EmptyDescription className='text-[12px]'>
                {isToolTabId(activeId) ? (
                  <Trans>{location.name} is on another environment. Plugins work with projects on this Mac.</Trans>
                ) : (
                  <Trans>
                    {location.name} is on another environment. Its files, search and terminals work from here.
                  </Trans>
                )}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : active ? (
          <TabContent tab={active} location={location} />
        ) : null}
      </div>
    </aside>
  )
}
