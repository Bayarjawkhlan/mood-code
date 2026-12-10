import type { ReactNode } from 'react'
import { useLayout } from '../store'
import { useHasTrafficLights, useToggleSpot } from '../utils'
import { PanelToggles } from './panel-toggles'

export const ThreadAreaFrame = ({ children }: { children: ReactNode }) => {
  const sidebarOpen = useLayout((state) => state.sidebarOpen)

  const toggleSpot = useToggleSpot()
  const hasTrafficLights = useHasTrafficLights()

  // With the left sidebar hidden the traffic lights reach over the splits card, so it keeps the strip below them.
  const hasStrip = toggleSpot === 'topStrip' || (!sidebarOpen && hasTrafficLights)
  return (
    <div className='flex h-full min-w-0 flex-col bg-sidebar'>
      {hasStrip ? (
        <div data-tauri-drag-region='deep' className='flex h-11 shrink-0 items-center justify-end px-2'>
          {toggleSpot === 'topStrip' ? <PanelToggles /> : null}
        </div>
      ) : (
        <div data-tauri-drag-region='deep' className='h-2 shrink-0' />
      )}
      <div className='min-h-0 flex-1 px-2 pb-2'>
        <main data-thread-area className='h-full min-w-0 overflow-hidden rounded-xl border bg-background'>
          {children}
        </main>
      </div>
    </div>
  )
}
