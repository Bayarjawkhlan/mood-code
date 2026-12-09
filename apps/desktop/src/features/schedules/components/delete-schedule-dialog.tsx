import { Trans } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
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
import { useSchedules } from '../store'
import type { Schedule } from '../types'
import { deleteSchedule } from '../utils'

type DeleteScheduleDialogProps = {
  schedule: Schedule
  open: boolean
  onOpenChange: (open: boolean) => void
}

export const DeleteScheduleDialog = ({ schedule, open, onOpenChange }: DeleteScheduleDialogProps) => {
  const navigate = useNavigate()

  const handleDelete = () => {
    if (useSchedules.getState().viewingScheduleId === schedule.id) void navigate({ to: '/schedules' })
    void deleteSchedule(schedule.id)
  }

  const { name } = schedule
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Delete this schedule?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>
              “{name}”, its instructions, its chat and its history are removed. The threads of its past runs stay in the
              thread list. This cannot be undone.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant='destructive' onClick={handleDelete}>
            <Trans>Delete</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
