import { Trans, useLingui } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { PopoverAnchor } from '@/components/ui/popover'
import { ActivityPanel } from '@/features/activity/components/activity-panel'
import { useActivityPanel } from '@/features/activity/store'
import type { ActivityTab } from '@/features/activity/types'
import { useSettings } from '@/features/settings/store'
import { useKeepAwake } from '@/features/threads/store'
import { ActivityIcon, NetworkIcon } from 'lucide-react'
import { BarButton } from './bar-button'

export const ActivityMenu = () => {
  const { t } = useLingui()
  const keepAwake = useSettings((state) => state.keepAwake)
  const update = useSettings((state) => state.update)
  const isHeld = useKeepAwake((state) => state.isHeld)
  const openPanel = useActivityPanel((state) => state.open)

  const [isOpen, setIsOpen] = useState(false)
  const opensPanel = useRef(false)

  const handleOpenPanel = (tab: ActivityTab) => {
    opensPanel.current = true
    openPanel(tab)
  }

  return (
    <ActivityPanel>
      <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
        <PopoverAnchor asChild>
          <DropdownMenuTrigger asChild>
            <BarButton
              label={isHeld ? t`Activity monitor · Keeping this Mac awake` : t`Activity monitor`}
              side='right'
              isActive={isOpen}
              className='relative size-8'
            >
              <ActivityIcon />
              {isHeld ? (
                <span aria-hidden className='absolute top-1.5 right-1.5 size-1.5 rounded-full bg-[#61afef]' />
              ) : null}
            </BarButton>
          </DropdownMenuTrigger>
        </PopoverAnchor>
        <DropdownMenuContent
          side='right'
          align='end'
          className='min-w-64'
          onCloseAutoFocus={(event) => {
            // The panel takes focus as it opens; handing it back to the button would count as a click outside and close it.
            if (opensPanel.current) event.preventDefault()
            opensPanel.current = false
          }}
        >
          <DropdownMenuItem onSelect={() => handleOpenPanel('activity')}>
            <ActivityIcon />
            <Trans>Activity monitor</Trans>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => handleOpenPanel('ports')}>
            <NetworkIcon />
            <Trans>Open ports</Trans>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={keepAwake}
            onCheckedChange={(checked) => update({ keepAwake: checked })}
            className='items-start *:data-[slot=dropdown-menu-checkbox-item-indicator]:top-1.5'
          >
            <span className='flex flex-col gap-0.5'>
              <Trans>Keep this Mac awake while agents work</Trans>
              {isHeld ? (
                <span className='text-xs text-muted-foreground'>
                  <Trans>Holding the Mac awake</Trans>
                </span>
              ) : null}
            </span>
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ActivityPanel>
  )
}
