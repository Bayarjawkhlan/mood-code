import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useSettings } from '@/features/settings/store'
import { IconButton } from '@/features/shortcuts/components/icon-button'
import { useKeepAwake } from '@/features/threads/store'
import { ipc } from '@/lib/ipc'
import { RefreshCwIcon } from 'lucide-react'
import { ACTIVITY_TABS } from '../constants'
import { portsView } from '../rows'
import { useActivityPanel } from '../store'
import type { ActivityTab } from '../types'
import { closeActivityPanel, useActivityContext, usePolled } from '../utils'
import { ActivityList } from './activity-list'
import { PortsList } from './ports-list'
import { StopDialog } from './stop-dialog'

const isActivityTab = (value: string): value is ActivityTab => ACTIVITY_TABS.some((tab) => tab === value)

// `children` must hold the PopoverTrigger the panel opens from.
export const ActivityPanel = ({ sideOffset, children }: { sideOffset: number; children: ReactNode }) => {
  const { t } = useLingui()
  const tab = useActivityPanel((state) => state.tab)
  const open = useActivityPanel((state) => state.open)
  const isConfirming = useActivityPanel((state) => state.stopping !== null)

  const handleOpenChange = (isOpen: boolean) => {
    if (isOpen) open('activity')
    else closeActivityPanel()
  }

  return (
    <Popover open={tab !== null} onOpenChange={handleOpenChange}>
      {children}
      <PopoverContent
        side='right'
        align='end'
        sideOffset={sideOffset}
        aria-label={t`Activity monitor and open ports`}
        className='h-160 max-h-[calc(100vh-1rem)] w-150 max-w-[calc(100vw-1rem)] gap-0 rounded-[3px] p-0'
        onInteractOutside={(event) => {
          if (isConfirming) event.preventDefault()
        }}
      >
        {tab === null ? null : <PanelBody tab={tab} onTab={open} />}
        <StopDialog />
      </PopoverContent>
    </Popover>
  )
}

const PanelBody = ({ tab, onTab }: { tab: ActivityTab; onTab: (tab: ActivityTab) => void }) => {
  const { t } = useLingui()
  const refresh = useActivityPanel((state) => state.refresh)
  const keepAwake = useSettings((state) => state.keepAwake)
  const update = useSettings((state) => state.update)
  const isHeld = useKeepAwake((state) => state.isHeld)

  const ports = usePolled(ipc.activityPorts)
  const context = useActivityContext()

  const view = ports.data === null ? null : portsView(ports.data, context)
  const portCount = view === null ? null : view.own.length + view.other.length
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        if (isActivityTab(value)) onTab(value)
      }}
      className='min-h-0 flex-1 gap-0'
    >
      <div className='flex items-center justify-between gap-2 border-b px-3 py-1.5'>
        <TabsList variant='line'>
          <TabsTrigger value='activity'>
            <Trans>Activity</Trans>
          </TabsTrigger>
          <TabsTrigger value='ports'>
            <Trans>Ports</Trans>
            {portCount === null ? null : (
              <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>{portCount}</span>
            )}
          </TabsTrigger>
        </TabsList>
        <span className='flex items-center gap-1'>
          <span className='font-mono text-[11px] text-muted-foreground'>
            <Trans>every 2s</Trans>
          </span>
          <IconButton label={t`Refresh`} onClick={refresh}>
            <RefreshCwIcon />
          </IconButton>
        </span>
      </div>
      <TabsContent value='activity' className='min-h-0 flex-1 overflow-y-auto'>
        <ActivityList />
      </TabsContent>
      <TabsContent value='ports' className='min-h-0 flex-1 overflow-y-auto'>
        <PortsList view={view} error={ports.error} />
      </TabsContent>
      <Label className='flex shrink-0 items-start gap-2 border-t px-3 py-2.5 font-normal'>
        <Checkbox
          checked={keepAwake}
          onCheckedChange={(checked) => update({ keepAwake: checked === true })}
          className='mt-0.5'
        />
        <span className='flex flex-col gap-0.5'>
          <span className='text-[13px]'>
            <Trans>Keep this Mac awake while agents work</Trans>
          </span>
          {isHeld ? (
            <span className='text-xs text-muted-foreground'>
              <Trans>Holding the Mac awake</Trans>
            </span>
          ) : null}
        </span>
      </Label>
    </Tabs>
  )
}
