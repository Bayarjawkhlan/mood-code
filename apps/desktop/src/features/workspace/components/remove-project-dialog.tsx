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

import { useWorkspace } from '../store'
import type { Project } from '../types'
import { removeProject } from '../utils'

type RemoveProjectDialogProps = { project: Project | null; onClose: () => void; onRemoved?: () => void }

export const RemoveProjectDialog = ({ project, onClose, onRemoved }: RemoveProjectDialogProps) => {
  const threadCount = useWorkspace(
    (state) => state.threads.filter((thread) => project !== null && thread.projectId === project.id).length
  )

  const handleRemove = () => {
    if (!project) return
    removeProject(project)
    onRemoved?.()
  }

  return (
    <AlertDialog open={project !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {project?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {threadCount === 0
              ? 'The folder stays on disk.'
              : `Its ${threadCount} ${threadCount === 1 ? 'thread is' : 'threads are'} removed from Mood Code. The folder stays on disk.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={handleRemove}>
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
