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
import { removeProjectQuestion } from '../project-rules'
import { useWorkspace } from '../store'
import type { Project } from '../types'
import { removeProject } from '../utils'

type RemoveProjectDialogProps = { project: Project | null; onClose: () => void; onRemoved?: () => void }

export const RemoveProjectDialog = ({ project, onClose, onRemoved }: RemoveProjectDialogProps) => {
  // Read again when the language changes: the question is made outside this component.
  useLingui()
  const threadCount = useWorkspace(
    (state) => state.threads.filter((thread) => project !== null && thread.projectId === project.id).length
  )

  const question = project && removeProjectQuestion(project, threadCount)

  const handleRemove = () => {
    if (!project) return
    removeProject(project)
    onRemoved?.()
  }

  return (
    <AlertDialog open={project !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent size='sm'>
        <AlertDialogHeader>
          <AlertDialogTitle>{question?.title}</AlertDialogTitle>
          <AlertDialogDescription>{question?.text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant='destructive' onClick={handleRemove}>
            <Trans>Remove</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
