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
import { deleteThread } from '@/features/threads/utils'
import type { Thread } from '@/features/workspace/types'

type DeleteThreadDialogProps = { thread: Thread; open: boolean; onOpenChange: (open: boolean) => void }

export const DeleteThreadDialog = ({ thread, open, onOpenChange }: DeleteThreadDialogProps) => (
  <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete this thread?</AlertDialogTitle>
        <AlertDialogDescription>
          “{thread.title}”, its sub-threads and its{' '}
          {thread.projectId === null ? 'scratch folder' : 'file checkpoints'} are removed from Mood Code
          {thread.turnStartedAt === null ? '' : ', and its running turn is stopped'}. The agent CLI keeps its own
          transcript files. This cannot be undone.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={() => deleteThread(thread.id)}>
          Delete
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
)
