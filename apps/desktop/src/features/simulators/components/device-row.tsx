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
import type { SimDevice } from '@/lib/ipc'

import { useSimulators } from '../store'
import type { DeviceAction } from '../types'
import { deviceKey, eraseDevice, isRunning, openDevice, shutDownDevice } from '../utils'
import { DeviceLabel } from './device-label'

const ACTION_LABEL: Record<DeviceAction, string> = {
  opening: 'Opening…',
  shuttingDown: 'Shutting down…',
  erasing: 'Erasing…'
}

type EraseDialogProps = { device: SimDevice; open: boolean; onOpenChange: (open: boolean) => void }

const EraseDialog = ({ device, open, onOpenChange }: EraseDialogProps) => (
  <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Erase {device.name}?</AlertDialogTitle>
        <AlertDialogDescription>
          All apps, data and settings on this simulator{device.runtime ? ` (${device.runtime})` : ''} are deleted, as
          on a new device. This cannot be undone.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={() => void eraseDevice(device)}>
          Erase
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
)

type DeviceRowProps = { device: SimDevice; showRuntime: boolean }

export const DeviceRow = ({ device, showRuntime }: DeviceRowProps) => {
  const action = useSimulators((state) => state.busy[deviceKey(device)])

  const [isEraseOpen, setIsEraseOpen] = useState(false)

  const running = isRunning(device)
  const isIos = device.platform === 'ios'
  return (
    <div className="flex min-h-11 items-center gap-3 px-4 py-1.5">
      <DeviceLabel device={device} showRuntime={showRuntime} className="flex-1" />
      <div className="flex shrink-0 items-center gap-1">
        {action ? (
          <span className="flex items-center gap-1.5 px-2 text-xs text-muted-foreground" aria-live="polite">
            <Spinner className="size-3.5" />
            {ACTION_LABEL[action]}
          </span>
        ) : (
          <>
            {running ? (
              <Button variant="ghost" size="sm" onClick={() => void shutDownDevice(device)}>
                <PowerIcon data-icon="inline-start" />
                Shut down
              </Button>
            ) : null}
            {running && !isIos ? null : (
              <Button variant="outline" size="sm" onClick={() => void openDevice(device)}>
                <PlayIcon data-icon="inline-start" />
                {running ? 'Show' : 'Open'}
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
                aria-label={`More for ${device.name}`}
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
                {device.state === 'shutdown' ? 'Erase…' : 'Erase… (shut it down first)'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <EraseDialog device={device} open={isEraseOpen} onOpenChange={setIsEraseOpen} />
    </div>
  )
}
