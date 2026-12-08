import { useLingui } from '@lingui/react/macro'
import { RemoteIndicator } from '@/features/remote/components/remote-indicator'
import { useSettingsDialog } from '@/features/settings/store'
import { SimulatorButton } from '@/features/simulators/components/simulator-button'
import { KeepAwakeIndicator } from '@/features/threads/components/keep-awake-indicator'
import { cn } from '@/lib/utils'
import { isIdeWindow } from '@/lib/window'
import { PanelBottomIcon, PanelRightIcon, SettingsIcon } from 'lucide-react'
import { useLayout } from '../store'
import { BarButton } from './bar-button'
import { UsagePopover } from './usage-popover'

export const PanelToggles = ({ className }: { className?: string }) => {
  const { t } = useLingui()
  const terminalOpen = useLayout((state) => state.terminalOpen)
  const rightSidebarOpen = useLayout((state) => state.rightSidebarOpen)
  const toggleTerminal = useLayout((state) => state.toggleTerminal)
  const toggleRightSidebar = useLayout((state) => state.toggleRightSidebar)

  return (
    <div className={cn('flex shrink-0 items-center gap-0.5', className)}>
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
      {isIdeWindow ? null : (
        <>
          <KeepAwakeIndicator />
          <RemoteIndicator />
          <SimulatorButton />
          <UsagePopover />
        </>
      )}
      <BarButton label={t`Settings`} command='general.settings' onClick={() => useSettingsDialog.getState().open()}>
        <SettingsIcon />
      </BarButton>
    </div>
  )
}
