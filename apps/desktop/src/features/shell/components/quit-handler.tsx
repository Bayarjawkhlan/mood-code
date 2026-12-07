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

export const QuitHandler = () => {
  const quitMode = useSettings((state) => state.quitMode)
  const runningCount = useWorkspace(
    (state) => state.sessions.filter((session) => session.turnStartedAt !== null).length
  )

  const [isAsking, setIsAsking] = useState(false)

  useEffect(() => {
    ipc.appSetQuitMode(quitMode).catch((error: unknown) => console.error('Could not set the quit mode', error))
  }, [quitMode])

  useEffect(() => {
    const stopRequested = ipc.onQuitRequested(() => setIsAsking(true))
    const stopReleased = ipc.onQuitHoldReleased(() => toast('Hold ⌘Q to quit', { id: 'quit-hold', duration: 2000 }))
    return () => {
      void stopRequested.then((stop) => stop())
      void stopReleased.then((stop) => stop())
    }
  }, [])

  const handleQuit = () => {
    ipc.appQuit().catch((error: unknown) => toast.error(`Could not quit: ${String(error)}`))
  }

  return (
    <AlertDialog open={isAsking} onOpenChange={setIsAsking}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Quit Mood Code?</AlertDialogTitle>
          <AlertDialogDescription>
            {runningCount === 0
              ? 'Terminals and their running commands are closed.'
              : `${runningCount} ${runningCount === 1 ? 'session is' : 'sessions are'} still working and will be stopped.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction autoFocus onClick={handleQuit}>
            Quit
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
