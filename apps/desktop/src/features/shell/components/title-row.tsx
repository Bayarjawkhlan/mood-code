import { useLingui } from '@lingui/react/macro'
import { cn } from '@/lib/utils'
import { ArrowLeftIcon, ArrowRightIcon, PanelLeftIcon } from 'lucide-react'
import { useLayout } from '../store'
import { isMacOS, useHistoryNav } from '../utils'
import { AppMark } from './app-mark'
import { BarButton } from './bar-button'

export const TitleRowContent = ({ className }: { className?: string }) => {
  const { t } = useLingui()
  const sidebarOpen = useLayout((state) => state.sidebarOpen)
  const toggleSidebar = useLayout((state) => state.toggleSidebar)
  const isFullscreen = useLayout((state) => state.isFullscreen)

  const history = useHistoryNav()

  return (
    <div className={cn('flex min-w-0 items-center gap-1', className)}>
      {isMacOS() && !isFullscreen ? <span aria-hidden className='w-[68px] shrink-0' /> : null}
      <BarButton
        label={sidebarOpen ? t`Hide sidebar` : t`Show sidebar`}
        command='view.toggleSidebar'
        onClick={toggleSidebar}
      >
        <PanelLeftIcon />
      </BarButton>
      <span className='ml-1 flex min-w-0 items-center gap-1.5'>
        <AppMark />
        <span className='truncate font-medium text-foreground'>Mood Code</span>
      </span>
      <span className='ml-auto flex shrink-0 items-center'>
        <BarButton label={t`Back`} command='view.back' disabled={!history.canGoBack} onClick={history.back}>
          <ArrowLeftIcon />
        </BarButton>
        <BarButton label={t`Forward`} command='view.forward' disabled={!history.canGoForward} onClick={history.forward}>
          <ArrowRightIcon />
        </BarButton>
      </span>
    </div>
  )
}

export const TitleRow = () => (
  <div data-tauri-drag-region='deep' className='flex h-11 shrink-0 items-center px-2'>
    <TitleRowContent className='flex-1' />
  </div>
)
