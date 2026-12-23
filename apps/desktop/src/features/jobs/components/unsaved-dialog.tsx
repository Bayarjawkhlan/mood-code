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

type UnsavedDialogProps = { isOpen: boolean; onStay: () => void; onLeave: () => void }

export const UnsavedDialog = ({ isOpen, onStay, onLeave }: UnsavedDialogProps) => {
  const fieldRef = useRef<HTMLElement | null>(null)

  return (
    <AlertDialog open={isOpen} onOpenChange={(open) => (open ? null : onStay())}>
      <AlertDialogContent
        onOpenAutoFocus={() => {
          fieldRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          fieldRef.current?.focus()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Leave without saving?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>What you changed here is lost.</Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Keep editing</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant='destructive' onClick={onLeave}>
            <Trans>Leave</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
