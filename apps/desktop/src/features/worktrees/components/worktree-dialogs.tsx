import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import type { WorktreeState } from '@/lib/ipc'
import { useWorktreeDialog } from '../store'
import { deleteThreadWorktree, mergeWorktree, readWorktreeState, uncommittedLabel, unmergedLabel } from '../utils'

export const WorktreeDialogs = () => {
  const request = useWorktreeDialog((state) => state.request)
  const close = useWorktreeDialog((state) => state.close)
  const thread = useWorkspace((state) =>
    request ? (state.threads.find((item) => item.id === request.threadId) ?? null) : null
  )

  if (!request || !thread?.worktree) return null
  return request.kind === 'merge' ? (
    <MergeDialog key={thread.id} thread={thread} onClose={close} />
  ) : (
    <DeleteDialog key={thread.id} thread={thread} onClose={close} />
  )
}

type DialogProps = { thread: Thread; onClose: () => void }

const MergeDialog = ({ thread, onClose }: DialogProps) => {
  const { t } = useLingui()

  const [mode, setMode] = useState<'merge' | 'squash'>('squash')
  const [isBusy, setIsBusy] = useState(false)

  const handleMerge = async () => {
    setIsBusy(true)
    const merged = await mergeWorktree(thread.id, mode === 'squash')
    setIsBusy(false)
    if (merged) onClose()
  }

  const base = thread.worktree?.base ?? ''
  const branch = thread.worktree?.branch ?? ''
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Merge into {base}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>
              Brings the commits of {branch} into {base}. If the two conflict nothing is merged and the worktree stays
              as it is.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <RadioGroup
          value={mode}
          onValueChange={(value) => setMode(value === 'merge' ? 'merge' : 'squash')}
          aria-label={t`How to merge`}
          className='gap-3'
        >
          <Label className='flex items-start gap-2 font-normal'>
            <RadioGroupItem value='squash' className='mt-0.5' />
            <span className='flex flex-col gap-0.5'>
              <Trans>Squash into one commit</Trans>
              <span className='text-xs text-muted-foreground'>
                <Trans>Named after the thread</Trans>
              </span>
            </span>
          </Label>
          <Label className='flex items-start gap-2 font-normal'>
            <RadioGroupItem value='merge' className='mt-0.5' />
            <span className='flex flex-col gap-0.5'>
              <Trans>Merge commit</Trans>
              <span className='text-xs text-muted-foreground'>
                <Trans>Keeps every commit of the branch</Trans>
              </span>
            </span>
          </Label>
        </RadioGroup>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button disabled={isBusy} onClick={() => void handleMerge()}>
            <Trans>Merge</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const DeleteDialog = ({ thread, onClose }: DialogProps) => {
  const [state, setState] = useState<WorktreeState | null>(null)
  const [isLoaded, setIsLoaded] = useState(false)
  const [isConfirming, setIsConfirming] = useState(false)
  const [isBusy, setIsBusy] = useState(false)

  useEffect(() => {
    let isCurrent = true
    void readWorktreeState(thread).then((next) => {
      if (!isCurrent) return
      setState(next)
      setIsLoaded(true)
    })
    return () => {
      isCurrent = false
    }
  }, [thread])

  const uncommitted = state?.uncommitted ?? 0
  const unmerged = state?.unmerged ?? 0
  const needsSecondConfirm = uncommitted > 0 && !isConfirming

  const handleDelete = async () => {
    if (needsSecondConfirm) {
      setIsConfirming(true)
      return
    }
    setIsBusy(true)
    const deleted = await deleteThreadWorktree(thread.id, uncommitted > 0)
    setIsBusy(false)
    if (deleted) onClose()
  }

  const isRunning = thread.turnStartedAt !== null
  const branch = thread.worktree?.branch ?? ''
  const changes = uncommittedLabel(uncommitted)
  const commits = unmergedLabel(unmerged)
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Delete this worktree?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription className='flex flex-col gap-2'>
            {isRunning ? (
              <span>
                <Trans>The agent is still working in it. Stop the thread first.</Trans>
              </span>
            ) : state === null || !state.exists ? (
              <span>
                <Trans>Its folder is already gone; Mood Code forgets it and prunes git’s record of it.</Trans>
              </span>
            ) : (
              <>
                <span>
                  {uncommitted > 0 ? (
                    <Trans>Its folder is deleted with {changes}, which are lost.</Trans>
                  ) : (
                    <Trans>Its folder is deleted. It has no uncommitted changes.</Trans>
                  )}
                </span>
                <span>
                  {unmerged > 0 ? (
                    <Trans>
                      The branch {branch} is kept with its {commits}.
                    </Trans>
                  ) : (
                    <Trans>The branch {branch} is deleted too, once its work is in the base branch.</Trans>
                  )}
                </span>
                <span>
                  <Trans>
                    The thread stays and works in the project folder from now on. Its turn snapshots are deleted, so its
                    files can no longer be rolled back.
                  </Trans>
                </span>
              </>
            )}
            {isConfirming ? (
              <span className='font-medium text-destructive'>
                <Trans>Delete the worktree and lose {changes}? This cannot be undone.</Trans>
              </span>
            ) : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button variant='destructive' disabled={!isLoaded || isBusy || isRunning} onClick={() => void handleDelete()}>
            {isConfirming ? <Trans>Delete and lose changes</Trans> : <Trans>Delete worktree</Trans>}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
