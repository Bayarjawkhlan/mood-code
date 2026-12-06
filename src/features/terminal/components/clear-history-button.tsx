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

import { clearTerminalHistory } from '../utils'

type ClearHistoryButtonProps = {
  id: string
  describedBy: string
  // A project root clears that project's commands; null clears every project's and folder's.
  scope: string | null
  projectName?: string
}

export const ClearHistoryButton = ({ id, describedBy, scope, projectName }: ClearHistoryButtonProps) => {
  const [isConfirming, setIsConfirming] = useState(false)

  const where = scope === null ? 'in every project and folder' : `in ${projectName ?? 'this project'}`

  return (
    <>
      <Button id={id} aria-describedby={describedBy} variant="outline" size="sm" onClick={() => setIsConfirming(true)}>
        Clear…
      </Button>
      <AlertDialog open={isConfirming} onOpenChange={setIsConfirming}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Clear terminal history?</AlertDialogTitle>
            <AlertDialogDescription>
              Mood Code forgets the commands run in its terminals {where} and stops suggesting them. Your shell’s own
              history is not touched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void clearTerminalHistory(scope)}>
              Clear history
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
