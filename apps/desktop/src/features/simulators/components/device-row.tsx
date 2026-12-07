import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { EllipsisIcon, EraserIcon, PlayIcon, PowerIcon } from 'lucide-react'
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { useTranslate } from '@/lib/i18n'
import type { SimDevice } from '@/lib/ipc'

import { useSimulators } from '../store'
import type { DeviceAction } from '../types'
import { deviceKey, eraseDevice, isRunning, openDevice, shutDownDevice } from '../utils'
import { DeviceLabel } from './device-label'

const ACTION_LABEL = {
  opening: msg`Opening…`,
  shuttingDown: msg`Shutting down…`,
  erasing: msg`Erasing…`
} satisfies Record<DeviceAction, MessageDescriptor>

type EraseDialogProps = { device: SimDevice; open: boolean; onOpenChange: (open: boolean) => void }

const EraseDialog = ({ device, open, onOpenChange }: EraseDialogProps) => {
  const { name, runtime } = device
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Erase {name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {runtime ? (
              <Trans>
                All apps, data and settings on this simulator ({runtime}) are deleted, as on a new device. This cannot
                be undone.
              </Trans>
            ) : (
              <Trans>
                All apps, data and settings on this simulator are deleted, as on a new device. This cannot be undone.
              </Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => void eraseDevice(device)}>
            <Trans>Erase</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

type DeviceRowProps = { device: SimDevice; showRuntime: boolean }

export const DeviceRow = ({ device, showRuntime }: DeviceRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const action = useSimulators((state) => state.busy[deviceKey(device)])

  const [isEraseOpen, setIsEraseOpen] = useState(false)

  const { name } = device
  const running = isRunning(device)
  const isIos = device.platform === 'ios'
  return (
    <div className="flex min-h-11 items-center gap-3 px-4 py-1.5">
      <DeviceLabel device={device} showRuntime={showRuntime} className="flex-1" />
      <div className="flex shrink-0 items-center gap-1">
        {action ? (
          <span className="flex items-center gap-1.5 px-2 text-xs text-muted-foreground" aria-live="polite">
            <Spinner className="size-3.5" />
            {translate(ACTION_LABEL[action])}
          </span>
        ) : (
          <>
            {running ? (
              <Button variant="ghost" size="sm" onClick={() => void shutDownDevice(device)}>
                <PowerIcon data-icon="inline-start" />
                <Trans>Shut down</Trans>
              </Button>
            ) : null}
            {running && !isIos ? null : (
              <Button variant="outline" size="sm" onClick={() => void openDevice(device)}>
                <PlayIcon data-icon="inline-start" />
                {running ? <Trans>Show</Trans> : <Trans>Open</Trans>}
              </Button>
            )}
          </>
        )}
        {isIos ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t`More for ${name}`}
                className="text-muted-foreground"
              >
                <EllipsisIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                variant="destructive"
                disabled={device.state !== 'shutdown' || action !== undefined}
                onSelect={() => setIsEraseOpen(true)}
              >
                <EraserIcon />
                {device.state === 'shutdown' ? <Trans>Erase…</Trans> : <Trans>Erase… (shut it down first)</Trans>}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <EraseDialog device={device} open={isEraseOpen} onOpenChange={setIsEraseOpen} />
    </div>
  )
}
