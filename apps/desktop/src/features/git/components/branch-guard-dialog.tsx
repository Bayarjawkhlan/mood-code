import { GitBranchPlusIcon } from 'lucide-react'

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

import { useGit } from '../store'
import { resolveGuard } from '../utils'

export const BranchGuardDialog = ({ root }: { root: string }) => {
  const guard = useGit((state) => state.guard)

  const verb = guard?.plan === 'commit' ? 'Commit' : 'Commit & push'
  return (
    <AlertDialog open={guard !== null} onOpenChange={(open) => (open ? null : resolveGuard(root, 'abort'))}>
      <AlertDialogContent className="sm:max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>{verb} to default branch?</AlertDialogTitle>
          <AlertDialogDescription>
            You are on <span className="font-mono text-foreground">{guard?.branch}</span>, the repository’s default
            branch. You can commit here, or move your changes to a new feature branch named after the commit message
            first.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="sm:flex-wrap">
          <AlertDialogCancel onClick={() => resolveGuard(root, 'abort')}>Abort</AlertDialogCancel>
          <AlertDialogAction variant="outline" onClick={() => resolveGuard(root, 'commitHere')}>
            {verb} to {guard?.branch}
          </AlertDialogAction>
          <AlertDialogAction autoFocus onClick={() => resolveGuard(root, 'featureBranch')}>
            <GitBranchPlusIcon />
            Check out feature branch & continue
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
