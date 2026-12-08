import { useLingui } from '@lingui/react/macro'
import { RemoteIndicator } from '@/features/remote/components/remote-indicator'
import { useSettingsDialog } from '@/features/settings/store'
import { SimulatorButton } from '@/features/simulators/components/simulator-button'
import { cn } from '@/lib/utils'
import { PanelBottomIcon, PanelRightIcon, SettingsIcon, SquareCodeIcon } from 'lucide-react'
import { useLayout } from '../store'
import { BarButton } from './bar-button'
import { UsagePopover } from './usage-popover'

export const PanelToggles = ({ className }: { className?: string }) => {
  const { t } = useLingui()
  const isIdeView = useLayout((state) => state.ideView !== null)
  const terminalOpen = useLayout((state) => state.terminalOpen)
  const rightSidebarOpen = useLayout((state) => state.rightSidebarOpen)
  const toggleIdeView = useLayout((state) => state.toggleIdeView)
  const toggleTerminal = useLayout((state) => state.toggleTerminal)
  const toggleRightSidebar = useLayout((state) => state.toggleRightSidebar)

  return (
    <div className={cn('flex shrink-0 items-center gap-0.5', className)}>
      <BarButton label={t`IDE view`} command='view.toggleIdeView' isActive={isIdeView} onClick={toggleIdeView}>
        <SquareCodeIcon />
      </BarButton>
      <BarButton
        label={t`Toggle bottom panel`}
        command='view.toggleTerminal'
        isActive={terminalOpen}
        onClick={toggleTerminal}
      >
        <PanelBottomIcon />
      </BarButton>
      <BarButton
        label={t`Toggle right sidebar`}
        command='view.toggleRightSidebar'
        isActive={rightSidebarOpen}
        onClick={toggleRightSidebar}
      >
        <PanelRightIcon />
      </BarButton>
      <RemoteIndicator />
      <SimulatorButton />
      <UsagePopover />
      <BarButton label={t`Settings`} command='general.settings' onClick={() => useSettingsDialog.getState().open()}>
        <SettingsIcon />
      </BarButton>
    </div>
  )
}
