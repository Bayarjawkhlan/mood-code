import { useLingui } from '@lingui/react/macro'
import { openIdeWindow } from '@/features/ide-window/utils'
import { useSettingsDialog } from '@/features/settings/store'
import { SimulatorButton } from '@/features/simulators/components/simulator-button'
import { cn } from '@/lib/utils'
import { isIdeWindow } from '@/lib/window'
import { PanelBottomIcon, PanelRightIcon, SettingsIcon, SquareCodeIcon } from 'lucide-react'
import { useLayout } from '../store'
import { BarButton } from './bar-button'

export const PanelToggles = ({ className }: { className?: string }) => {
  const { t } = useLingui()

  // The main window's bottom panel and right sidebar toggles sit in the title row.
  if (!isIdeWindow) {
    return (
      <div className={cn('flex shrink-0 items-center gap-0.5', className)}>
        <BarButton label={t`Open IDE window`} command='view.openIdeWindow' onClick={openIdeWindow}>
          <SquareCodeIcon />
        </BarButton>
        <SimulatorButton />
      </div>
    )
  }

  return (
    <div className={cn('flex shrink-0 items-center gap-0.5', className)}>
      <LayoutToggles />
      <BarButton label={t`Settings`} command='general.settings' onClick={() => useSettingsDialog.getState().open()}>
        <SettingsIcon />
      </BarButton>
    </div>
  )
}

export const LayoutToggles = () => {
  const { t } = useLingui()
  const terminalOpen = useLayout((state) => state.terminalOpen)
  const rightSidebarOpen = useLayout((state) => state.rightSidebarOpen)
  const toggleTerminal = useLayout((state) => state.toggleTerminal)
  const toggleRightSidebar = useLayout((state) => state.toggleRightSidebar)

  return (
    <>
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
    </>
  )
}
