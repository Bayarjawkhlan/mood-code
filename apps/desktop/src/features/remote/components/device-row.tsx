import { SmartphoneIcon } from 'lucide-react'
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
import { formatDateTime } from '@/features/workspace/utils'
import type { RemoteDevice } from '@/lib/ipc'

import { lastSeenText, peerLabel, revokeDevice } from '../utils'

type DeviceRowProps = { device: RemoteDevice; now: number }

export const DeviceRow = ({ device, now }: DeviceRowProps) => {
  const [isConfirming, setIsConfirming] = useState(false)

  const paired = new Date(device.pairedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })
  const seen = lastSeenText(device, now)
  return (
    <div className="flex min-h-14 items-center gap-3 px-4 py-3">
      <SmartphoneIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-2 text-[13px] leading-5 text-foreground">
          <span className="truncate">{device.name}</span>
          {device.connection !== null ? (
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-git-added" />
              Connected · {peerLabel(device.connection)}
            </span>
          ) : null}
        </div>
        <div className="truncate text-xs leading-4 text-muted-foreground">
          <span>{device.platform}</span> · <span title={formatDateTime(device.pairedAt)}>paired {paired}</span>
          {seen ? ` · ${seen}` : ''} · <span className="font-mono">{device.fingerprint}</span>
        </div>
      </div>
      <Button variant="ghost" size="sm" onClick={() => setIsConfirming(true)}>
        Revoke
      </Button>
      <AlertDialog open={isConfirming} onOpenChange={setIsConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke {device.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It disconnects now and can no longer control Mood Code. To use it again, pair it with a new QR code.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void revokeDevice(device.id, device.name)}>
              Revoke
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
