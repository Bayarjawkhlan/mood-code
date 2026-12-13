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
import { baseName } from '@/features/files/paths'
import { useHub } from '../store'
import { saveHubFile } from '../utils'

export const LeaveDialog = () => {
  const leaving = useHub((state) => state.leaving)
  const path = useHub((state) => state.open?.path ?? '')
  const setLeaving = useHub((state) => state.setLeaving)

  const handleSave = async () => {
    setLeaving(null)
    if (await saveHubFile()) leaving?.()
  }

  const handleDiscard = () => {
    setLeaving(null)
    const { open, setDraft } = useHub.getState()
    if (open) setDraft(open.text)
    leaving?.()
  }

  const name = baseName(path)
  return (
    <AlertDialog open={leaving !== null} onOpenChange={(isOpen) => (isOpen ? null : setLeaving(null))}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Save your changes to {name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>Discarding loses the edits you made since the last save.</Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant='outline' onClick={handleDiscard}>
            <Trans>Discard</Trans>
          </AlertDialogAction>
          <AlertDialogAction onClick={() => void handleSave()}>
            <Trans>Save</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
