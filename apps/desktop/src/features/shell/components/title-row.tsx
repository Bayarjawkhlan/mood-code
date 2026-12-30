import { useLingui } from '@lingui/react/macro'
import { PomodoroTimer } from '@/features/pomodoro/components/pomodoro-timer'
import { useSplits } from '@/features/splits/store'
import { openSplitPicker } from '@/features/splits/utils'
import { TabStrip } from '@/features/tabs/components/tab-strip'
import { Columns2Icon, PanelLeftIcon } from 'lucide-react'
import { useLayout } from '../store'
import { useHasTrafficLights } from '../utils'
import { BarButton } from './bar-button'
import { LayoutToggles } from './panel-toggles'

export const TitleRow = () => {
  const { t } = useLingui()
  const sidebarOpen = useLayout((state) => state.sidebarOpen)
  const toggleSidebar = useLayout((state) => state.toggleSidebar)
  const isSplit = useSplits((state) => state.splits.length > 1)

  const hasTrafficLights = useHasTrafficLights()

  return (
    <header
      data-tauri-drag-region='deep'
      className='flex h-9.5 shrink-0 items-stretch border-b border-line bg-rail text-sidebar-foreground select-none'
    >
      {/* The traffic lights sit 16px in and take about 54px. */}
      <span aria-hidden className={hasTrafficLights ? 'w-19.5 shrink-0' : 'w-2 shrink-0'} />
      <div className='flex shrink-0 items-center pr-1'>
        <BarButton
          label={sidebarOpen ? t`Collapse sidebar` : t`Expand sidebar`}
          command='view.toggleSidebar'
          isActive={!sidebarOpen}
          onClick={toggleSidebar}
        >
          <PanelLeftIcon />
        </BarButton>
      </div>
      <TabStrip />
      <div className='flex shrink-0 items-center gap-0.5 border-l border-line px-1.5'>
        <PomodoroTimer />
        <BarButton
          label={t`Open thread in new split`}
          command='thread.openInSplit'
          isActive={isSplit}
          onClick={openSplitPicker}
        >
          <Columns2Icon />
        </BarButton>
        <span data-tour='panels' className='flex items-center gap-0.5'>
          <LayoutToggles />
        </span>
      </div>
    </header>
  )
}
