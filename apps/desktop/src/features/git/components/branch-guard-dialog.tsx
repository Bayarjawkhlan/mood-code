import { Trans, useLingui } from '@lingui/react/macro'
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
import { GitBranchPlusIcon } from 'lucide-react'
import { useGit } from '../store'
import { resolveGuard } from '../utils'

export const BranchGuardDialog = ({ root }: { root: string }) => {
  const { t } = useLingui()
  const guard = useGit((state) => state.guard)

  const branch = guard?.branch ?? ''
  const title = guard?.plan === 'commit' ? t`Commit to default branch?` : t`Commit & push to default branch?`
  const commitHere = guard?.plan === 'commit' ? t`Commit to ${branch}` : t`Commit & push to ${branch}`
  return (
    <AlertDialog open={guard !== null} onOpenChange={(open) => (open ? null : resolveGuard(root, 'abort'))}>
      <AlertDialogContent className='data-[size=default]:sm:max-w-lg'>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>
              You are on <span className='font-mono text-foreground'>{branch}</span>, the repository’s default branch.
              You can commit here, or move your changes to a new feature branch named after the commit message first.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className='sm:flex-wrap'>
          <AlertDialogCancel onClick={() => resolveGuard(root, 'abort')}>
            <Trans>Abort</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant='outline' onClick={() => resolveGuard(root, 'commitHere')}>
            {commitHere}
          </AlertDialogAction>
          <AlertDialogAction autoFocus onClick={() => resolveGuard(root, 'featureBranch')}>
            <GitBranchPlusIcon />
            <Trans>Check out feature branch & continue</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
