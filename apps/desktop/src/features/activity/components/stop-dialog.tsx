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
import { useActivityPanel } from '../store'
import { stopProcess } from '../utils'

export const StopDialog = () => {
  const target = useActivityPanel((state) => state.stopping)
  const askStop = useActivityPanel((state) => state.askStop)

  const name = target?.name ?? ''
  const pid = target?.pid ?? 0
  return (
    <AlertDialog
      open={target !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) askStop(null)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Stop {name}?</Trans>
          </AlertDialogTitle>
          <p className='font-mono text-xs text-muted-foreground'>
            <Trans>pid {pid}</Trans>
          </p>
          <AlertDialogDescription>
            {target?.threadId ? (
              <Trans>
                The thread’s turn stops and its agent process ends with everything it started, such as dev servers. The
                next prompt starts the agent again.
              </Trans>
            ) : (
              <Trans>The process ends with everything it started. Unsaved work in it is lost.</Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction
            variant='destructive'
            onClick={() => {
              if (target) void stopProcess(target)
            }}
          >
            <Trans>Stop</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
