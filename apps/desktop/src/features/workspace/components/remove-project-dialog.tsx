import { Plural, Trans } from '@lingui/react/macro'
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
          <AlertDialogTitle>
            <Trans>Remove {project?.name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {threadCount === 0 ? (
              <Trans>The folder stays on disk.</Trans>
            ) : (
              <Plural
                value={threadCount}
                one="Its # thread is removed from Mood Code. The folder stays on disk."
                other="Its # threads are removed from Mood Code. The folder stays on disk."
              />
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={handleRemove}>
            <Trans>Remove</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
