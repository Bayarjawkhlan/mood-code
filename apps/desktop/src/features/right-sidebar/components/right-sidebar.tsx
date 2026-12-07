import { Trans, useLingui } from '@lingui/react/macro'
import type { KeyboardEvent } from 'react'

import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { FormatterAlert } from '@/features/formatter/components/formatter-alert'
import { PanelToggles } from '@/features/shell/components/panel-toggles'
import { useLayout } from '@/features/shell/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useActiveLocation } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'

import { RIGHT_SIDEBAR_TABS } from '../constants'
import type { RightSidebarTabId } from '../types'
import { ProjectPicker } from './project-picker'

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
  return (
    <aside aria-label={t`Project`} className="flex h-full min-w-0 flex-col bg-sidebar text-sidebar-foreground">
      <div data-tauri-drag-region="deep" className="flex h-11 shrink-0 items-center gap-1 px-2">
        <div className="flex min-w-0 flex-1">
          <ProjectPicker location={location} />
        </div>
        <PanelToggles />
      </div>
      {location?.project ? <FormatterAlert key={location.project.id} project={location.project} /> : null}
      <div
        role="tablist"
        aria-label={t`Project views`}
        className="flex h-9 shrink-0 items-center gap-0.5 border-b px-1.5"
      >
        {RIGHT_SIDEBAR_TABS.map((item) => (
          <IconTooltip key={item.id} label={translate(item.label)} command={item.command}>
            <button
              type="button"
              role="tab"
              id={tabId(item.id)}
              aria-selected={item.id === active.id}
              aria-controls={PANEL_ID}
              tabIndex={item.id === active.id ? 0 : -1}
              onClick={() => setTab(item.id)}
              onKeyDown={handleTabKeyDown}
              className={cn(
                'focus-ring flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
                item.id === active.id && 'bg-sidebar-accent text-foreground'
              )}
            >
              <item.icon className="size-3.5" />
              {translate(item.label)}
            </button>
          </IconTooltip>
        ))}
      </div>
      <div
        role="tabpanel"
        id={PANEL_ID}
        aria-labelledby={tabId(active.id)}
        className="flex min-h-0 flex-1 flex-col"
      >
        {location ? (
          <Content location={location} />
        ) : (
          <Empty className="flex-1 justify-start gap-2 p-4 pt-8">
            <EmptyHeader>
              <EmptyTitle className="text-[13px]">
                <Trans>No project</Trans>
              </EmptyTitle>
              <EmptyDescription className="text-[12px]">
                <Trans>Open a thread or pick a project above to see its files here.</Trans>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </div>
    </aside>
  )
}
