import { Trans } from '@lingui/react/macro'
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
import type { ConnectionService } from '@/lib/ipc'
import { SERVICES } from '../constants'
import type { ConnectionUse } from '../uses'
import { disconnect } from '../utils'
import { useUseLabels } from './service-row'

type DisconnectDialogProps = {
  service: ConnectionService
  uses: ReadonlyArray<ConnectionUse>
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
}

export const DisconnectDialog = ({ service, uses, isOpen, onOpenChange }: DisconnectDialogProps) => {
  const labels = useUseLabels(uses)
  const { name } = SERVICES[service]
  return (
    <AlertDialog open={isOpen} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Disconnect {name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {service === 'linear' ? (
              <Trans>Mood Code deletes the key from this computer. Jobs that are on the board stay. This stops:</Trans>
            ) : uses.length > 0 ? (
              <Trans>Mood Code deletes both tokens from this computer. This stops:</Trans>
            ) : (
              <Trans>Mood Code deletes both tokens from this computer. No trigger uses the connection.</Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className='max-h-60 list-disc overflow-y-auto pl-5 text-[13px] text-foreground'>
          {uses.map((use, index) => (
            <li key={use.id}>{labels[index]}</li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant='destructive' onClick={() => void disconnect(service)}>
            <Trans>Disconnect</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
