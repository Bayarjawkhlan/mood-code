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
import { deleteSchedule } from '../utils'

type DeleteScheduleDialogProps = {
  schedule: Schedule
  open: boolean
  onOpenChange: (open: boolean) => void
}

export const DeleteScheduleDialog = ({ schedule, open, onOpenChange }: DeleteScheduleDialogProps) => (
  <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete this schedule?</AlertDialogTitle>
        <AlertDialogDescription>
          “{schedule.name}”, its instructions, its chat and its history are removed. The sessions of its past runs stay
          in the session list. This cannot be undone.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={() => void deleteSchedule(schedule.id)}>
          Delete
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
)
