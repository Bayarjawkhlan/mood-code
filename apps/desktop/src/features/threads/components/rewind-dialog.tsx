import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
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
import { Checkbox } from '@/components/ui/checkbox'
import type { FileSnapshot } from '@/features/workspace/types'
import { revertBlockedReason } from '../utils'

type RewindDialogProps = {
  open: boolean
  fileSnapshot: FileSnapshot
  isStart: boolean
  canRewindChat: boolean
  returnsPrompt: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (restoreFiles: boolean) => void
}

export const RewindDialog = ({
  open,
  fileSnapshot,
  isStart,
  canRewindChat,
  returnsPrompt,
  onOpenChange,
  onConfirm
}: RewindDialogProps) => {
  const { t } = useLingui()

  const blockedReason = revertBlockedReason(fileSnapshot)

  const [restoreFiles, setRestoreFiles] = useState(blockedReason === null)

  const filesNote = (
    <Trans>
      The folder’s files go back to how they were then: later changes are undone and files created since are removed,
      except files git ignores and untracked files over 20 MB.
    </Trans>
  )
  if (!canRewindChat) {
    return (
      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent className='data-[size=default]:sm:max-w-lg'>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isStart ? (
                <Trans>Restore files to the start?</Trans>
              ) : (
                <Trans>Restore files to before this prompt?</Trans>
              )}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>This agent cannot rewind its chat, so the chat stays as it is.</Trans> {filesNote}
              {blockedReason ? <span className='mt-2 block text-destructive'>{blockedReason}</span> : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' disabled={blockedReason !== null} onClick={() => onConfirm(true)}>
              <Trans>Restore files</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    )
  }
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className='data-[size=default]:sm:max-w-lg'>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {isStart ? <Trans>Roll back to start?</Trans> : <Trans>Rewind to before this prompt?</Trans>}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {!returnsPrompt ? (
              <Trans>
                The chat goes back to before this prompt. Someone else asked for it, so it does not return to the
                composer.
              </Trans>
            ) : isStart ? (
              <Trans>The chat goes back to before your first prompt, which returns to the composer.</Trans>
            ) : (
              <Trans>
                The chat goes back to before this prompt. Your prompt and attachments return to the composer.
              </Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <label className='flex items-start gap-2.5 rounded-md text-sm has-disabled:cursor-not-allowed'>
          <Checkbox
            className='mt-0.5'
            checked={restoreFiles}
            disabled={blockedReason !== null}
            aria-label={t`Restore files`}
            onCheckedChange={(checked) => setRestoreFiles(checked === true)}
          />
          <span className='flex min-w-0 flex-col gap-0.5'>
            <span className='font-medium'>
              <Trans>Restore files</Trans>
            </span>
            <span className='text-xs text-muted-foreground'>{blockedReason ?? filesNote}</span>
          </span>
        </label>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction
            variant={restoreFiles ? 'destructive' : 'default'}
            onClick={() => onConfirm(restoreFiles && blockedReason === null)}
          >
            {isStart ? <Trans>Roll back</Trans> : <Trans>Rewind</Trans>}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
