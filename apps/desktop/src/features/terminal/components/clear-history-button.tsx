import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { Trans } from '@lingui/react/macro'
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
  useLingui()
  const [isConfirming, setIsConfirming] = useState(false)

  const project = projectName ?? t`this project`
  const where = scope === null ? t`in every project and folder` : t`in ${project}`

  return (
    <>
      <Button id={id} aria-describedby={describedBy} variant="outline" size="sm" onClick={() => setIsConfirming(true)}>
        <Trans>Clear…</Trans>
      </Button>
      <AlertDialog open={isConfirming} onOpenChange={setIsConfirming}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Clear terminal history?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                Mood Code forgets the commands run in its terminals {where} and stops suggesting them. Your shell’s own
                history is not touched.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void clearTerminalHistory(scope)}>
              <Trans>Clear history</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
