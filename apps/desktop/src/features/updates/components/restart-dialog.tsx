import { Plural, Trans } from '@lingui/react/macro'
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

type RestartDialogProps = {
  open: boolean
  runningCount: number
  onOpenChange: (open: boolean) => void
  onRestart: () => void
}

export const RestartDialog = ({ open, runningCount, onOpenChange, onRestart }: RestartDialogProps) => (
  <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent size='sm'>
      <AlertDialogHeader>
        <AlertDialogTitle>
          <Trans>Restart to update?</Trans>
        </AlertDialogTitle>
        <AlertDialogDescription>
          <Plural
            value={runningCount}
            one='# thread is still working and will be stopped.'
            other='# threads are still working and will be stopped.'
          />
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>
          <Trans>Cancel</Trans>
        </AlertDialogCancel>
        <AlertDialogAction autoFocus onClick={onRestart}>
          <Trans>Restart now</Trans>
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
)
