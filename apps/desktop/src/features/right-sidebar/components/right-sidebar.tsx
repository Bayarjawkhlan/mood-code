import { Trans, useLingui } from '@lingui/react/macro'
import type { KeyboardEvent } from 'react'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { NOT_ON_REMOTE } from '@/features/environments/constants'
import { PluginNudge } from '@/features/plugins/components/plugin-nudge'
import { PanelToggles } from '@/features/shell/components/panel-toggles'
import { useLayout } from '@/features/shell/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useActiveLocation } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { isIdeWindow } from '@/lib/window'
import { RIGHT_SIDEBAR_TABS } from '../constants'
import type { RightSidebarTabId } from '../types'
import { LocationPicker } from './location-picker'

const tabId = (id: RightSidebarTabId) => `right-sidebar-tab-${id}`
const PANEL_ID = 'right-sidebar-panel'

export const RightSidebar = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const tab = useLayout((state) => state.rightSidebarTab)
  const setTab = useLayout((state) => state.setRightSidebarTab)

  const location = useActiveLocation()

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const count = RIGHT_SIDEBAR_TABS.length
    const index = RIGHT_SIDEBAR_TABS.findIndex((item) => item.id === tab)
    const moves: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1 + count,
      Home: 0,
      End: count - 1
    }
    const move = moves[event.key]
    const target = move === undefined ? undefined : RIGHT_SIDEBAR_TABS[move % count]
    if (!target) return
    event.preventDefault()
    setTab(target.id)
    document.getElementById(tabId(target.id))?.focus()
  }

  const active = RIGHT_SIDEBAR_TABS.find((item) => item.id === tab) ?? RIGHT_SIDEBAR_TABS[0]
  const Content = active.render
  const isRemote = location?.environmentId !== undefined
  // Only the file tree reaches another environment; the other tabs stay visible, dimmed, and say why.
  const isUnavailable = (id: RightSidebarTabId) => isRemote && id !== 'files'
  const tabLabel = (item: (typeof RIGHT_SIDEBAR_TABS)[number]) =>
    isUnavailable(item.id) ? `${translate(item.label)} · ${translate(NOT_ON_REMOTE)}` : translate(item.label)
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
        <div role='tablist' aria-label={t`Project views`} className='flex min-w-0 flex-1 items-center gap-0.5'>
          {RIGHT_SIDEBAR_TABS.map((item) => (
            <IconTooltip key={item.id} label={tabLabel(item)} command={item.command}>
              <button
                type='button'
                role='tab'
                id={tabId(item.id)}
                aria-selected={item.id === active.id}
                aria-disabled={isUnavailable(item.id) || undefined}
                aria-controls={PANEL_ID}
                tabIndex={item.id === active.id ? 0 : -1}
                onClick={() => setTab(item.id)}
                onKeyDown={handleTabKeyDown}
                aria-label={translate(item.label)}
                className={cn(
                  'flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground focus-ring hover:bg-sidebar-accent hover:text-foreground',
                  item.id === active.id && 'bg-sidebar-accent text-foreground',
                  isUnavailable(item.id) && 'opacity-50'
                )}
              >
                <item.icon className='size-3.5' />
                <span className='hidden @[18rem]:inline'>{translate(item.label)}</span>
              </button>
            </IconTooltip>
          ))}
        </div>
        <PanelToggles />
      </div>
      <div className='shrink-0 p-2'>
        <LocationPicker location={location} />
      </div>
      {location?.project && !isRemote ? <PluginNudge key={location.project.id} project={location.project} /> : null}
      <div role='tabpanel' id={PANEL_ID} aria-labelledby={tabId(active.id)} className='flex min-h-0 flex-1 flex-col'>
        {location && isUnavailable(active.id) ? (
          <Empty className='flex-1 justify-start gap-2 p-4 pt-8'>
            <EmptyHeader>
              <EmptyTitle className='text-[13px]'>{translate(NOT_ON_REMOTE)}</EmptyTitle>
              <EmptyDescription className='text-[12px]'>
                <Trans>{location.name} is on another environment. Its files and terminals work from here.</Trans>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : location ? (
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
        )}
      </div>
    </aside>
  )
}
