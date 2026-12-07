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
import { deleteThread } from '@/features/threads/utils'
import type { Thread } from '@/features/workspace/types'

type DeleteThreadDialogProps = { thread: Thread; open: boolean; onOpenChange: (open: boolean) => void }

const Consequences = ({ thread }: { thread: Thread }) => {
  const { title } = thread
  const isRunning = thread.turnStartedAt !== null
  if (thread.projectId === null) {
    return isRunning ? (
      <Trans>
        “{title}”, its sub-threads and its scratch folder are removed from Mood Code, and its running turn is stopped.
        The agent CLI keeps its own transcript files. This cannot be undone.
      </Trans>
    ) : (
      <Trans>
        “{title}”, its sub-threads and its scratch folder are removed from Mood Code. The agent CLI keeps its own
        transcript files. This cannot be undone.
      </Trans>
    )
  }
  return isRunning ? (
    <Trans>
      “{title}”, its sub-threads and its file checkpoints are removed from Mood Code, and its running turn is stopped.
      The agent CLI keeps its own transcript files. This cannot be undone.
    </Trans>
  ) : (
    <Trans>
      “{title}”, its sub-threads and its file checkpoints are removed from Mood Code. The agent CLI keeps its own
      transcript files. This cannot be undone.
    </Trans>
  )
}

export const DeleteThreadDialog = ({ thread, open, onOpenChange }: DeleteThreadDialogProps) => (
  <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>
          <Trans>Delete this thread?</Trans>
        </AlertDialogTitle>
        <AlertDialogDescription>
          <Consequences thread={thread} />
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>
          <Trans>Cancel</Trans>
        </AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={() => deleteThread(thread.id)}>
          <Trans>Delete</Trans>
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
)
