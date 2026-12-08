import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { useTranslate } from '@/lib/i18n'
import type { RemoteDeviceKind, RemoteListenMode, RemoteStatus } from '@/lib/ipc'
import { XIcon } from 'lucide-react'
import { ADDRESS_REFRESH_MS, DEFAULT_PORT, LISTEN_OPTIONS, MAX_CUSTOM_ADDRESSES } from '../constants'
import { useRemote } from '../store'
import { cleanAddress, configureRemote, openTailscale, resetPairingKey, serverText } from '../utils'
import { DeviceRow } from './device-row'
import { PairDialog } from './pair-dialog'

type GroupProps = { title: string; description?: string; action?: ReactNode; children: ReactNode }

export const Group = ({ title, description, action, children }: GroupProps) => (
  <div className='flex flex-col gap-3'>
    <div className='flex min-h-7 items-end gap-3 px-4'>
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <h3 className='text-[13px] font-medium text-foreground'>{title}</h3>
        {description ? <p className='text-xs text-pretty text-muted-foreground'>{description}</p> : null}
      </div>
      {action}
    </div>
    <div className='divide-y overflow-hidden rounded-lg border bg-card'>{children}</div>
  </div>
)

const PortInput = ({ port }: { port: number }) => {
  const [text, setText] = useState(String(port))

  const handleApply = async () => {
    const next = Number(text)
    if (next === port) return
    if (!Number.isInteger(next) || !(await configureRemote({ port: next }))) setText(String(port))
  }

  return (
    <Input
      id='remote-port'
      aria-describedby='remote-port-description'
      inputMode='numeric'
      value={text}
      onChange={(event) => setText(event.target.value.replace(/\D/g, '').slice(0, 5))}
      onBlur={() => void handleApply()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
      className='w-24 text-right text-[13px] tabular-nums'
    />
  )
}

const CustomAddresses = ({ addresses }: { addresses: Array<string> }) => {
  const { t } = useLingui()
  const [text, setText] = useState('')

  const handleAdd = async () => {
    const address = cleanAddress(text)
    if (address === '' || addresses.includes(address)) return setText('')
    if (await configureRemote({ customAddresses: [...addresses, address] })) setText('')
  }

  const isFull = addresses.length >= MAX_CUSTOM_ADDRESSES
  return (
    <SettingsRowFrame
      id='remote-custom-address'
      title={t`Custom addresses`}
      description={t`Host names or IPs added to the QR code, for a VPN or a port forward. A port forward opens this port to the internet; connections still need a paired phone and are encrypted.`}
      stacked
    >
      <div className='flex w-full flex-col gap-2'>
        {addresses.length > 0 ? (
          <ul className='flex flex-wrap gap-1.5'>
            {addresses.map((address) => (
              <li
                key={address}
                className='flex items-center gap-1 rounded-md border bg-background py-0.5 pr-0.5 pl-2 font-mono text-xs'
              >
                {address}
                <Button
                  variant='ghost'
                  size='icon-xs'
                  aria-label={t`Remove ${address}`}
                  onClick={() =>
                    void configureRemote({ customAddresses: addresses.filter((item) => item !== address) })
                  }
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <form
          className='flex gap-2'
          onSubmit={(event) => {
            event.preventDefault()
            void handleAdd()
          }}
        >
          <Input
            id='remote-custom-address'
            aria-describedby='remote-custom-address-description'
            placeholder={isFull ? t`At most ${MAX_CUSTOM_ADDRESSES} addresses` : t`mac.example.com or 203.0.113.7`}
            disabled={isFull}
            value={text}
            onChange={(event) => setText(event.target.value)}
            className='text-[13px]'
          />
          <Button type='submit' variant='secondary' disabled={isFull || text.trim() === ''}>
            <Trans>Add</Trans>
          </Button>
        </form>
      </div>
    </SettingsRowFrame>
  )
}

const Addresses = ({ status }: { status: RemoteStatus }) => {
  const { t } = useLingui()
  const tailscale = status.addresses.find((address) => address.kind === 'tailscale')
  const shown = status.addresses.filter((address) => status.listen === 'all' || address.kind === 'tailscale')
  return (
    <Group title={t`Addresses`} description={t`A phone connects to one of these on port ${status.port}.`}>
      {shown.map((address) => (
        <div key={address.ip} className='flex min-h-11 items-center gap-3 px-4 py-2 text-[13px]'>
          <span className='flex-1 font-mono'>{address.ip}</span>
          <span className='text-xs text-muted-foreground'>
            {address.kind === 'tailscale' ? 'Tailscale' : `LAN · ${address.interface}`}
          </span>
        </div>
      ))}
      {tailscale ? null : (
        <div className='flex min-h-11 items-center gap-3 px-4 py-2 text-[13px]'>
          <span className='flex-1 text-muted-foreground'>
            <Trans>Tailscale not running</Trans>
          </span>
          <Button variant='ghost' size='sm' onClick={() => void openTailscale()}>
            <Trans>Get Tailscale</Trans>
          </Button>
        </div>
      )}
      <CustomAddresses addresses={status.customAddresses} />
    </Group>
  )
}

export const DevicesSection = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const status = useRemote((state) => state.status)
  const error = useRemote((state) => state.error)
  const refresh = useRemote((state) => state.refresh)

  const [pairing, setPairing] = useState<RemoteDeviceKind | null>(null)
  const [isResetting, setIsResetting] = useState(false)
  const [now, setNow] = useState(Date.now)

  const isListening = status?.server.state === 'listening'

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => {
      setNow(Date.now())
      void refresh()
    }, ADDRESS_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refresh])

  if (!status) {
    return <p className='px-4 text-xs text-muted-foreground'>{error ?? t`Loading…`}</p>
  }

  const server = serverText(status.server)
  return (
    <div className='flex flex-col gap-8'>
      <div className='divide-y rounded-lg border bg-card'>
        <SettingsRowFrame
          id='remote-enabled'
          title={t`Allow mobile connections`}
          description={
            <>
              <Trans>
                Paired phones can read and drive your threads, terminals and project files. Every connection is
                encrypted.
              </Trans>
              {server ? (
                <span
                  className={
                    status.server.state === 'listening' ? 'block text-muted-foreground' : 'block text-destructive'
                  }
                >
                  {server}
                </span>
              ) : null}
            </>
          }
        >
          <Switch
            id='remote-enabled'
            aria-describedby='remote-enabled-description'
            checked={status.enabled}
            onCheckedChange={(enabled) => void configureRemote({ enabled })}
          />
        </SettingsRowFrame>
        <SettingsRowFrame
          id='remote-port'
          title={t`Port`}
          description={t`Applied when you leave the field. The default is ${DEFAULT_PORT}.`}
        >
          <PortInput key={status.port} port={status.port} />
        </SettingsRowFrame>
        <SettingsRowFrame
          id='remote-listen'
          title={t`Listen on`}
          description={t`Tailscale only accepts phones on your tailnet and ignores the local network. This computer only takes nothing from the network: other desktops reach it over SSH.`}
        >
          <Select
            value={status.listen}
            onValueChange={(listen) => void configureRemote({ listen: listen as RemoteListenMode })}
          >
            <SelectTrigger id='remote-listen' aria-describedby='remote-listen-description' className='w-44 text-[13px]'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position='popper' align='end'>
              <SelectGroup>
                {LISTEN_OPTIONS.map((option) => (
                  <SelectItem key={option.id} value={option.id} className='text-[13px]'>
                    {translate(option.label)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingsRowFrame>
      </div>

      {isListening && status.listen !== 'localhost' ? <Addresses status={status} /> : null}

      <Group
        title={t`Paired devices`}
        description={t`Each phone or desktop pairs once; Revoke disconnects it for good.`}
        action={
          <div className='flex gap-2'>
            <Button size='sm' variant='outline' disabled={!isListening} onClick={() => setPairing('desktop')}>
              <Trans>Pair a desktop</Trans>
            </Button>
            <Button size='sm' disabled={!isListening} onClick={() => setPairing('phone')}>
              <Trans>Pair a phone</Trans>
            </Button>
          </div>
        }
      >
        {status.devices.length > 0 ? (
          status.devices.map((device) => <DeviceRow key={device.id} device={device} now={now} />)
        ) : (
          <p className='px-4 py-3 text-xs text-muted-foreground'>
            {isListening ? t`No devices paired yet.` : t`Turn on Allow mobile connections to pair a device.`}
          </p>
        )}
      </Group>

      <div className='rounded-lg border bg-card'>
        <SettingsRowFrame
          id='remote-reset'
          title={t`Reset pairing key`}
          description={t`Makes a new key for this computer and unpairs every phone and desktop.`}
        >
          <Button id='remote-reset' variant='outline' size='sm' onClick={() => setIsResetting(true)}>
            <Trans>Reset…</Trans>
          </Button>
        </SettingsRowFrame>
      </div>

      <PairDialog
        kind={pairing ?? 'phone'}
        open={pairing !== null}
        onOpenChange={(open) => {
          if (!open) setPairing(null)
        }}
      />
      <AlertDialog open={isResetting} onOpenChange={setIsResetting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Reset the pairing key?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>Every paired phone disconnects and has to scan a new QR code. This cannot be undone.</Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={() => void resetPairingKey()}>
              <Trans>Reset</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
