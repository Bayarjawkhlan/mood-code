import { useLingui } from '@lingui/react'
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
import type { Schedule } from '../types'
import { deleteSchedule, deleteScheduleText } from '../utils'

type DeleteScheduleDialogProps = {
  schedule: Schedule
  open: boolean
  onOpenChange: (open: boolean) => void
}

export const DeleteScheduleDialog = ({ schedule, open, onOpenChange }: DeleteScheduleDialogProps) => {
  useLingui()

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Delete this automation?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>{deleteScheduleText(schedule)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant='destructive' onClick={() => void deleteSchedule(schedule.id)}>
            <Trans>Delete</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
