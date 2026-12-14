import { Plural, Trans } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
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
import { runCliUpdate, runCliUpdateWhenIdle } from '@/features/models/cli-updates'
import { SignInCommand } from '@/features/models/components/sign-in-command'
import { useProviders } from '@/features/models/store'
import { runningOnBinary } from '@/features/models/update-rules'
import { threadChoice } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { CliUpdate, ProviderInstance } from '@/lib/ipc'

type CliUpdateDialogProps = {
  instance: ProviderInstance
  update: CliUpdate
  binary: string
  onClose: () => void
}

export const CliUpdateDialog = ({ instance, update, binary, onClose }: CliUpdateDialogProps) => {
  const statuses = useProviders((state) => state.statuses)
  const running = useWorkspace(
    useShallow((state) => runningOnBinary(state.threads, (thread) => threadChoice(thread).instanceId, statuses, binary))
  )
  const isWaiting = useProviders((state) => state.waitingUpdates.includes(binary))

  const handleRun = () => {
    onClose()
    runCliUpdate(instance, update, binary)
  }

  const handleWait = () => {
    onClose()
    runCliUpdateWhenIdle(instance, update, binary)
  }

  const { displayName } = instance
  const { latest, command } = update
  return (
    <AlertDialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
      <AlertDialogContent className='data-[size=default]:sm:max-w-lg'>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>
              Update {displayName} to {latest}?
            </Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {update.runnable ? (
              <Trans>Mood Code runs this command in a new terminal tab, then reads the version again.</Trans>
            ) : (
              <Trans>
                Mood Code could not tell how this CLI was installed, so it does not run anything for you. This is the
                usual command; run it where you installed the CLI.
              </Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <SignInCommand command={command} />
        {update.runnable && running.length > 0 ? (
          <div className='flex flex-col gap-1.5 rounded-sm border border-line px-3 py-2.5'>
            <p className='text-[12.5px] text-foreground'>
              <Plural
                value={running.length}
                one='# thread is running on this CLI. Updating it now can break its turn.'
                other='# threads are running on this CLI. Updating it now can break their turns.'
              />
            </p>
            <ul className='flex flex-col gap-0.5'>
              {running.map((thread) => (
                <li key={thread.id} className='truncate font-mono text-[11.5px] text-muted-foreground'>
                  {thread.title}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{update.runnable ? <Trans>Not now</Trans> : <Trans>Close</Trans>}</AlertDialogCancel>
          {update.runnable && running.length > 0 ? (
            <>
              <Button variant='outline' onClick={handleRun}>
                <Trans>Update now</Trans>
              </Button>
              <AlertDialogAction disabled={isWaiting} onClick={handleWait}>
                <Trans>Update when they finish</Trans>
              </AlertDialogAction>
            </>
          ) : update.runnable ? (
            <AlertDialogAction onClick={handleRun}>
              <Trans>Run</Trans>
            </AlertDialogAction>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
