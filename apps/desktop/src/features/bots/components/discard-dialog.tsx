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

type DiscardDialogProps = { name: string; onDiscard: () => void; onClose: () => void }

export const DiscardDialog = ({ name, onDiscard, onClose }: DiscardDialogProps) => (
  <AlertDialog open onOpenChange={(open) => (open ? null : onClose())}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>
          <Trans>Discard your changes to {name}?</Trans>
        </AlertDialogTitle>
        <AlertDialogDescription>
          <Trans>What you typed since the last save is lost.</Trans>
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>
          <Trans>Keep editing</Trans>
        </AlertDialogCancel>
        <AlertDialogAction variant='destructive' onClick={onDiscard}>
          <Trans>Discard</Trans>
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
)
