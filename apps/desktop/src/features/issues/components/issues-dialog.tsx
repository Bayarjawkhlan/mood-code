import { useLingui } from '@lingui/react/macro'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { addGithubIssues } from '@/features/jobs/utils'
import type { Project } from '@/features/workspace/types'
import { usePicking } from '../use-picking'
import { GithubIssues } from './github-issues'

type IssuesDialogProps = { root: string; repo: string; project: Project | null; onClose: () => void }

export const IssuesDialog = ({ root, repo, project, onClose }: IssuesDialogProps) => {
  const { t } = useLingui()
  const picking = usePicking((place, numbers) => addGithubIssues(place, numbers, project?.id ?? null), onClose)

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className='flex h-[90vh] w-[90vw] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none'>
        <div className='flex shrink-0 items-center border-b px-4 py-3 pr-12'>
          <DialogTitle className='truncate text-sm font-semibold'>{t`Issues · ${repo}`}</DialogTitle>
          <DialogDescription className='sr-only'>{t`GitHub issues of ${repo}`}</DialogDescription>
        </div>
        <GithubIssues root={root} project={project} picking={picking} isLocked={picking.isAdding} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}
