import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { IconButton } from '@/features/shortcuts/components/icon-button'
import { RefreshCwIcon } from 'lucide-react'
import { ACTIVITY_TABS } from '../constants'
import { useActivityPanel } from '../store'
import type { ActivityTab } from '../types'
import { closeActivityPanel } from '../utils'
import { ActivityList } from './activity-list'
import { PortsList } from './ports-list'
import { StopDialog } from './stop-dialog'

const isActivityTab = (value: string): value is ActivityTab => ACTIVITY_TABS.some((tab) => tab === value)

// `children` must hold the PopoverAnchor the panel opens beside.
export const ActivityPanel = ({ children }: { children: ReactNode }) => {
  const { t } = useLingui()
  const tab = useActivityPanel((state) => state.tab)
  const open = useActivityPanel((state) => state.open)
  const refresh = useActivityPanel((state) => state.refresh)
  const isConfirming = useActivityPanel((state) => state.stopping !== null)

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) closeActivityPanel()
  }

  return (
    <Popover open={tab !== null} onOpenChange={handleOpenChange}>
      {children}
      <PopoverContent
        side='right'
        align='end'
        sideOffset={8}
        aria-label={t`Activity monitor and open ports`}
        className='h-160 max-h-[calc(100vh-1rem)] w-100 gap-0 p-0'
        onInteractOutside={(event) => {
          if (isConfirming) event.preventDefault()
        }}
      >
        {tab === null ? null : (
          <Tabs
            value={tab}
            onValueChange={(value) => {
              if (isActivityTab(value)) open(value)
            }}
            className='min-h-0 flex-1 gap-0'
          >
            <div className='flex items-center justify-between gap-2 border-b px-2.5 py-2'>
              <TabsList>
                <TabsTrigger value='activity'>
                  <Trans>Activity</Trans>
                </TabsTrigger>
                <TabsTrigger value='ports'>
                  <Trans>Ports</Trans>
                </TabsTrigger>
              </TabsList>
              <IconButton label={t`Refresh`} onClick={refresh}>
                <RefreshCwIcon />
              </IconButton>
            </div>
            <TabsContent value='activity' className='min-h-0 flex-1 overflow-y-auto'>
              <ActivityList />
            </TabsContent>
            <TabsContent value='ports' className='min-h-0 flex-1 overflow-y-auto'>
              <PortsList />
            </TabsContent>
          </Tabs>
        )}
        <StopDialog />
      </PopoverContent>
    </Popover>
  )
}
