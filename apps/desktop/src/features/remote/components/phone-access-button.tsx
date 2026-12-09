import { Trans, useLingui } from '@lingui/react/macro'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useSettingsDialog } from '@/features/settings/store'
import { BarButton } from '@/features/shell/components/bar-button'
import { cn } from '@/lib/utils'
import { RadioTowerIcon, SmartphoneIcon } from 'lucide-react'
import { useRemote } from '../store'
import { configureRemote } from '../utils'

export const PhoneAccessButton = () => {
  const { t } = useLingui()
  const isOpen = useRemote((state) => state.isAccessMenuOpen)
  const setOpen = useRemote((state) => state.setAccessMenuOpen)
  const isEnabled = useRemote((state) => state.status?.enabled ?? false)
  const isListening = useRemote((state) => state.status?.server.state === 'listening')
  const connected = useRemote(
    (state) => state.status?.devices.filter((device) => device.connection !== null).length ?? 0
  )

  const label = isListening ? t`Phone access on · ${connected} connected` : t`Phone access off`
  return (
    <DropdownMenu open={isOpen} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <BarButton
          label={label}
          side='right'
          isActive={isOpen || connected > 0}
          className={cn('relative size-8', !isListening && 'text-muted-foreground/70')}
        >
          <RadioTowerIcon />
          {connected > 0 ? (
            <span aria-hidden className='absolute top-1.5 right-1.5 size-1.5 rounded-full bg-git-added' />
          ) : null}
        </BarButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side='right' align='end' className='min-w-60'>
        <DropdownMenuGroup>
          <DropdownMenuLabel>{label}</DropdownMenuLabel>
          <DropdownMenuCheckboxItem
            checked={isEnabled}
            onCheckedChange={(enabled) => void configureRemote({ enabled })}
          >
            <Trans>Allow mobile connections</Trans>
          </DropdownMenuCheckboxItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => useSettingsDialog.getState().open('devices')}>
          <SmartphoneIcon />
          <Trans>Paired devices…</Trans>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
