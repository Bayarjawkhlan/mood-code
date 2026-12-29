import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { Plural, Trans } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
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
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import { leaveCovers } from '../covers'

export const QuitHandler = () => {
  useLingui()
  const quitMode = useSettings((state) => state.quitMode)
  const runningCount = useWorkspace((state) => state.threads.filter((thread) => thread.turnStartedAt !== null).length)

  const [isAsking, setIsAsking] = useState(false)

  useEffect(() => {
    ipc.appSetQuitMode(quitMode).catch((error: unknown) => console.error('Could not set the quit mode', error))
  }, [quitMode])

  useEffect(() => {
    const stopRequested = ipc.onQuitRequested(() => {
      leaveCovers()
      setIsAsking(true)
    })
    const stopReleased = ipc.onQuitHoldReleased(() => toast(t`Hold ⌘Q to quit`, { id: 'quit-hold', duration: 2000 }))
    return () => {
      void stopRequested.then((stop) => stop())
      void stopReleased.then((stop) => stop())
    }
  }, [])

  const handleQuit = () => {
    ipc.appQuit().catch((error: unknown) => {
      const reason = String(error)
      toast.error(t`Could not quit: ${reason}`)
    })
  }

  return (
    <AlertDialog open={isAsking} onOpenChange={setIsAsking}>
      <AlertDialogContent size='sm'>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Quit Mood Code?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {runningCount === 0 ? (
              <Trans>Terminals and their running commands are closed.</Trans>
            ) : (
              <Plural
                value={runningCount}
                one='# thread is still working and will be stopped.'
                other='# threads are still working and will be stopped.'
              />
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction autoFocus onClick={handleQuit}>
            <Trans>Quit</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
