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

type EditFromHereDialogProps = {
  open: boolean
  // Why files cannot be reverted, or null when they can.
  revertBlockedReason: string | null
  onOpenChange: (open: boolean) => void
  onConfirm: (revertFiles: boolean) => void
}

export const EditFromHereDialog = ({ open, revertBlockedReason, onOpenChange, onConfirm }: EditFromHereDialogProps) => {
  const keepRef = useRef<HTMLButtonElement>(null)

  // Radix focuses Cancel by default; the safe default here is keeping the changes.
  const handleOpenAutoFocus = (event: Event) => {
    event.preventDefault()
    keepRef.current?.focus()
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-lg" onOpenAutoFocus={handleOpenAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>Edit from here?</AlertDialogTitle>
          <AlertDialogDescription>
            Rewind the chat to before this message. Your prompt and attachments return to the composer. “Revert files
            too” also undoes the file changes made since then.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          {revertBlockedReason ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="inline-flex">
                  <Button variant="destructive" disabled className="w-full">
                    Revert files too
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{revertBlockedReason}</TooltipContent>
            </Tooltip>
          ) : (
            <AlertDialogAction variant="destructive" onClick={() => onConfirm(true)}>
              Revert files too
            </AlertDialogAction>
          )}
          <AlertDialogAction ref={keepRef} onClick={() => onConfirm(false)}>
            Revert and keep changes
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
