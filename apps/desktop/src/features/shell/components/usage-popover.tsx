import { useLingui } from '@lingui/react/macro'
import { GaugeIcon } from 'lucide-react'
import { useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { UsageList } from '@/features/settings/components/usage-list'
import { useSettings } from '@/features/settings/store'

import { BarButton } from './bar-button'

export const UsagePopover = () => {
  const { t } = useLingui()
  const isShown = useSettings((state) => state.usageInTopBar)

  const [isOpen, setIsOpen] = useState(false)

  if (!isShown) return null

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <BarButton label={t`Usage`} isActive={isOpen}>
          <GaugeIcon />
        </BarButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[440px] gap-0 p-0">
        {isOpen ? <UsageList className="max-h-[70vh] overflow-y-auto" /> : null}
      </PopoverContent>
    </Popover>
  )
}
