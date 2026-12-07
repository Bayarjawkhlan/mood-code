import { PanelBottomIcon, PanelRightIcon, SettingsIcon } from 'lucide-react'

import { RemoteIndicator } from '@/features/remote/components/remote-indicator'
import { useSettingsDialog } from '@/features/settings/store'
import { SimulatorButton } from '@/features/simulators/components/simulator-button'
import { cn } from '@/lib/utils'

import { useLayout } from '../store'
import { BarButton } from './bar-button'
import { UsagePopover } from './usage-popover'

export const PanelToggles = ({ className }: { className?: string }) => {
  const terminalOpen = useLayout((state) => state.terminalOpen)
  const rightSidebarOpen = useLayout((state) => state.rightSidebarOpen)
  const toggleTerminal = useLayout((state) => state.toggleTerminal)
  const toggleRightSidebar = useLayout((state) => state.toggleRightSidebar)

  return (
    <div className={cn('flex shrink-0 items-center gap-0.5', className)}>
      <BarButton
        label="Toggle bottom panel"
        command="view.toggleTerminal"
        isActive={terminalOpen}
        onClick={toggleTerminal}
      >
        <PanelBottomIcon />
      </BarButton>
      <BarButton
        label="Toggle right sidebar"
        command="view.toggleRightSidebar"
        isActive={rightSidebarOpen}
        onClick={toggleRightSidebar}
      >
        <PanelRightIcon />
      </BarButton>
      <RemoteIndicator />
      <SimulatorButton />
      <UsagePopover />
      <BarButton label="Settings" command="general.settings" onClick={() => useSettingsDialog.getState().open()}>
        <SettingsIcon />
      </BarButton>
    </div>
  )
}
