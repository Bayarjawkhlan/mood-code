import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { UsageList } from '@/features/settings/components/usage-list'
import { useSettings } from '@/features/settings/store'
import { openUsageDashboard } from '@/features/usage/utils'
import { ChartAreaIcon, GaugeIcon } from 'lucide-react'
import { BarButton } from './bar-button'

export const UsagePopover = () => {
  const { t } = useLingui()
  const isShown = useSettings((state) => state.usageInTopBar)

  const [isOpen, setIsOpen] = useState(false)

  const handleOpenDashboard = () => {
    setIsOpen(false)
    openUsageDashboard()
  }

  if (!isShown) return null

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <BarButton label={t`Usage`} isActive={isOpen}>
          <GaugeIcon />
        </BarButton>
      </PopoverTrigger>
      <PopoverContent align='end' className='w-[440px] gap-0 p-0'>
        {isOpen ? <UsageList className='max-h-[70vh] overflow-y-auto' /> : null}
        <div className='border-t p-2'>
          <Button variant='ghost' size='sm' className='w-full justify-start text-[13px]' onClick={handleOpenDashboard}>
            <ChartAreaIcon data-icon='inline-start' />
            <Trans>Open usage dashboard</Trans>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
