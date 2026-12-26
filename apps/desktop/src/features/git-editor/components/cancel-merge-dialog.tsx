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
import type { GitMergeKind, GitUnfinished } from '@/lib/ipc'
import { cancelUnfinished } from '../unfinished'

type CancelMergeDialogProps = { root: string; unfinished: GitUnfinished; onClose: () => void }

export const CancelMergeDialog = ({ root, unfinished: { kind, solved }, onClose }: CancelMergeDialogProps) => (
  <AlertDialog open onOpenChange={(open) => (open ? null : onClose())}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>
          <Question kind={kind} />
        </AlertDialogTitle>
        <AlertDialogDescription>
          <Trans>Your branch goes back to how it was before.</Trans>{' '}
          {kind !== 'merge' ? (
            <Trans>What you solved so far is lost.</Trans>
          ) : solved > 0 ? (
            <Plural
              value={solved}
              one='What you solved in # file is lost.'
              other='What you solved in # files is lost.'
            />
          ) : null}{' '}
          <Trans>Other changes that are not committed can be lost too. This cannot be undone.</Trans>
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>
          <Trans>Go back</Trans>
        </AlertDialogCancel>
        <AlertDialogAction variant='destructive' onClick={() => void cancelUnfinished(root, kind)}>
          <CancelLabel kind={kind} />
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
)

const Question = ({ kind }: { kind: GitMergeKind }) => {
  switch (kind) {
    case 'merge':
      return <Trans>Cancel the merge?</Trans>
    case 'rebase':
      return <Trans>Cancel the rebase?</Trans>
    case 'cherryPick':
      return <Trans>Cancel the cherry-pick?</Trans>
    case 'revert':
      return <Trans>Cancel the revert?</Trans>
  }
}

export const CancelLabel = ({ kind }: { kind: GitMergeKind }) => {
  switch (kind) {
    case 'merge':
      return <Trans>Cancel merge</Trans>
    case 'rebase':
      return <Trans>Cancel rebase</Trans>
    case 'cherryPick':
      return <Trans>Cancel cherry-pick</Trans>
    case 'revert':
      return <Trans>Cancel revert</Trans>
  }
}
