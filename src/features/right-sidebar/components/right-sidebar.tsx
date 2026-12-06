import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { FormatterAlert } from '@/features/formatter/components/formatter-alert'
import { PanelToggles } from '@/features/shell/components/panel-toggles'
import { useLayout } from '@/features/shell/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useActiveLocation } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { RIGHT_SIDEBAR_TABS } from '../constants'
import { ProjectPicker } from './project-picker'

export const RightSidebar = () => {
  const tab = useLayout((state) => state.rightSidebarTab)
  const setTab = useLayout((state) => state.setRightSidebarTab)

  const location = useActiveLocation()

  const active = RIGHT_SIDEBAR_TABS.find((item) => item.id === tab) ?? RIGHT_SIDEBAR_TABS[0]
  const Content = active.render
  return (
    <aside aria-label="Project" className="flex h-full min-w-0 flex-col bg-sidebar text-sidebar-foreground">
      <div data-tauri-drag-region="deep" className="flex h-11 shrink-0 items-center gap-1 px-2">
        <div className="flex min-w-0 flex-1">
          <ProjectPicker location={location} />
        </div>
        <PanelToggles />
      </div>
      {location?.project ? <FormatterAlert key={location.project.id} project={location.project} /> : null}
      <div role="tablist" aria-label="Project views" className="flex h-9 shrink-0 items-center gap-0.5 border-b px-1.5">
        {RIGHT_SIDEBAR_TABS.map((item) => (
          <IconTooltip key={item.id} label={item.label} command={item.command}>
            <button
              type="button"
              role="tab"
              aria-selected={item.id === active.id}
              onClick={() => setTab(item.id)}
              className={cn(
                'focus-ring flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
                item.id === active.id && 'bg-sidebar-accent text-foreground'
              )}
            >
              <item.icon className="size-3.5" />
              {item.label}
            </button>
          </IconTooltip>
        ))}
      </div>
      <div role="tabpanel" aria-label={active.label} className="flex min-h-0 flex-1 flex-col">
        {location ? (
          <Content location={location} />
        ) : (
          <Empty className="flex-1 justify-start gap-2 p-4 pt-8">
            <EmptyHeader>
              <EmptyTitle className="text-[13px]">No project</EmptyTitle>
              <EmptyDescription className="text-[12px]">
                Open a session or pick a project above to see its files here.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </div>
    </aside>
  )
}
