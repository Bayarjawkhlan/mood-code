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
import { deleteSession } from '@/features/sessions/utils'
import type { Session } from '@/features/workspace/types'

type DeleteSessionDialogProps = { session: Session; open: boolean; onOpenChange: (open: boolean) => void }

export const DeleteSessionDialog = ({ session, open, onOpenChange }: DeleteSessionDialogProps) => (
  <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete this session?</AlertDialogTitle>
        <AlertDialogDescription>
          “{session.title}”, its sub-sessions and its{' '}
          {session.projectId === null ? 'scratch folder' : 'file checkpoints'} are removed from Mood Code
          {session.turnStartedAt === null ? '' : ', and its running turn is stopped'}. The agent CLI keeps its own
          transcript files. This cannot be undone.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={() => deleteSession(session.id)}>
          Delete
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
)
