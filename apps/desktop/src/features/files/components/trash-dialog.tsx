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
import { baseName } from '../paths'
import { useFiles } from '../store'
import { trashItems, unsavedUnder } from '../utils'

export const TrashDialog = () => {
  const trashing = useFiles((state) => state.trashing)
  const setTrashing = useFiles((state) => state.setTrashing)

  const paths = trashing ?? []
  const [first] = paths
  const name = first ? baseName(first) : ''
  const count = paths.length
  const unsaved = unsavedUnder(paths).join(', ')
  return (
    <AlertDialog open={trashing !== null} onOpenChange={(open) => !open && setTrashing(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {count === 1 ? (
              <Trans>Move “{name}” to the Trash?</Trans>
            ) : (
              <Plural value={count} one='Move # item to the Trash?' other='Move # items to the Trash?' />
            )}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {unsaved ? (
              <Trans>Unsaved changes in {unsaved} will be lost. You can restore the files from the Trash.</Trans>
            ) : (
              <Trans>You can restore it from the Trash.</Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant='destructive' onClick={() => void trashItems(paths)}>
            <Trans>Move to Trash</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
