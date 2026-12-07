import { useLingui } from '@lingui/react'
import { Trans } from '@lingui/react/macro'
import { useRef } from 'react'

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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { FileSnapshot } from '@/features/workspace/types'

import { revertBlockedReason as blockedReasonOf } from '../utils'

type EditFromHereDialogProps = {
  open: boolean
  fileSnapshot: FileSnapshot | null
  onOpenChange: (open: boolean) => void
  onConfirm: (revertFiles: boolean) => void
}

export const EditFromHereDialog = ({ open, fileSnapshot, onOpenChange, onConfirm }: EditFromHereDialogProps) => {
  useLingui()

  const keepRef = useRef<HTMLButtonElement>(null)

  const revertBlockedReason = fileSnapshot ? blockedReasonOf(fileSnapshot) : null

  // Radix focuses Cancel by default; the safe default here is keeping the changes.
  const handleOpenAutoFocus = (event: Event) => {
    event.preventDefault()
    keepRef.current?.focus()
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-lg" onOpenAutoFocus={handleOpenAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Edit from here?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>
              Rewind the chat to before this message. Your prompt and attachments return to the composer. “Revert files
              too” also undoes the file changes made since then.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          {revertBlockedReason ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="inline-flex">
                  <Button variant="destructive" disabled className="w-full">
                    <Trans>Revert files too</Trans>
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{revertBlockedReason}</TooltipContent>
            </Tooltip>
          ) : (
            <AlertDialogAction variant="destructive" onClick={() => onConfirm(true)}>
              <Trans>Revert files too</Trans>
            </AlertDialogAction>
          )}
          <AlertDialogAction ref={keepRef} onClick={() => onConfirm(false)}>
            <Trans>Revert and keep changes</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
