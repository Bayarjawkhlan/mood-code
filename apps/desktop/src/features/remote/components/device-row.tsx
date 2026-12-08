import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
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
import { MEDIUM_DATE, formatDate, formatDateTime, useDateFormat } from '@/lib/dates'
import type { RemoteDevice } from '@/lib/ipc'
import { LaptopIcon, SmartphoneIcon } from 'lucide-react'
import { lastSeenText, peerLabel, revokeDevice } from '../utils'

type DeviceRowProps = { device: RemoteDevice; now: number }

export const DeviceRow = ({ device, now }: DeviceRowProps) => {
  const { t } = useLingui()
  useDateFormat()

  const [isConfirming, setIsConfirming] = useState(false)

  const paired = formatDate(device.pairedAt, MEDIUM_DATE)
  const seen = lastSeenText(device, now)
  const Icon = device.kind === 'desktop' ? LaptopIcon : SmartphoneIcon
  return (
    <div className='flex min-h-14 items-center gap-3 px-4 py-3'>
      <Icon aria-hidden className='size-4 shrink-0 text-muted-foreground' />
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <div className='flex items-center gap-2 text-[13px] leading-5 text-foreground'>
          <span className='truncate'>{device.name}</span>
          {device.connection !== null ? (
            <span className='flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground'>
              <span aria-hidden className='size-1.5 rounded-full bg-git-added' />
              <Trans>Connected · {peerLabel(device.connection)}</Trans>
            </span>
          ) : null}
        </div>
        <div className='truncate text-xs leading-4 text-muted-foreground'>
          <span>{device.platform}</span> · <span title={formatDateTime(device.pairedAt)}>{t`paired ${paired}`}</span>
          {seen ? ` · ${seen}` : ''} · <span className='font-mono'>{device.fingerprint}</span>
        </div>
      </div>
      <Button variant='ghost' size='sm' onClick={() => setIsConfirming(true)}>
        <Trans>Revoke</Trans>
      </Button>
      <AlertDialog open={isConfirming} onOpenChange={setIsConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Revoke {device.name}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              {device.kind === 'desktop' ? (
                <Trans>
                  It disconnects now and can no longer use this computer as an environment. To use it again, pair it
                  with a new code.
                </Trans>
              ) : (
                <Trans>
                  It disconnects now and can no longer control Mood Code. To use it again, pair it with a new QR code.
                </Trans>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={() => void revokeDevice(device.id, device.name)}>
              <Trans>Revoke</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
