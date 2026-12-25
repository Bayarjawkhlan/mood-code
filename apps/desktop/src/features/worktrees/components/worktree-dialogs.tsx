import { useLingui as useCatalog } from '@lingui/react'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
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
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import type { WorktreeState } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { GitMergeIcon } from 'lucide-react'
import { afterwardsNote, mergeQuestion, removalQuestion } from '../questions'
import { useWorktreeDialog } from '../store'
import { threadsOn, worktreeTarget } from '../targets'
import type { UnusedWorktree } from '../types'
import { deleteListedWorktree, deleteThreadWorktree, ignoredLabel, mergeWorktree, readWorktreeState } from '../utils'

export const WorktreeDialogs = () => {
  const request = useWorktreeDialog((state) => state.request)
  const close = useWorktreeDialog((state) => state.close)
  const thread = useWorkspace((state) =>
    request && 'threadId' in request ? (state.threads.find((item) => item.id === request.threadId) ?? null) : null
  )

  if (request?.kind === 'deleteUnused') {
    return <DeleteUnusedDialog project={request.project} entry={request.entry} onClose={close} />
  }
  if (!request || !thread?.worktree) return null
  return request.kind === 'merge' ? (
    <MergeDialog key={thread.id} thread={thread} onClose={close} />
  ) : (
    <DeleteThreadWorktreeDialog key={thread.id} thread={thread} onClose={close} />
  )
}

type DialogProps = { thread: Thread; onClose: () => void }

const useSharers = (thread: Thread) =>
  useWorkspace(
    useShallow((state) => {
      const target = thread.worktree ? worktreeTarget(thread.worktree) : null
      return target === null ? [thread] : threadsOn(state.threads, target)
    })
  )

const useProjectPath = (thread: Thread) =>
  useWorkspace((state) => state.projects.find((project) => project.id === thread.projectId)?.path ?? null)

const MergeDialog = ({ thread, onClose }: DialogProps) => {
  const { t } = useLingui()
  const sharers = useSharers(thread)

  const [mode, setMode] = useState<'merge' | 'squash'>('squash')
  const [deletesWorktree, setDeletesWorktree] = useState(true)
  const [deletesBranch, setDeletesBranch] = useState(false)
  const [state, setState] = useState<WorktreeState | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  const root = useProjectPath(thread)
  const path = thread.worktree?.path ?? null
  const base = thread.worktree?.base ?? ''
  useEffect(() => {
    let isCurrent = true
    void readWorktreeState(root, path, base).then((next) => {
      if (isCurrent) setState(next)
    })
    return () => {
      isCurrent = false
    }
  }, [root, path, base])

  const handleMerge = async () => {
    setIsBusy(true)
    const merged = await mergeWorktree(thread.id, mode === 'squash')
    if (merged && deletesWorktree) await deleteThreadWorktree(thread.id, false, { keepBranch: !deletesBranch })
    setIsBusy(false)
    if (merged) onClose()
  }

  const unmerged = state?.unmerged ?? null
  const ignored = state ? ignoredLabel(state.ignored) : null
  const branch = thread.worktree?.branch ?? ''
  const title = thread.title
  const question = mergeQuestion({ branch, base })
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{question.title}</AlertDialogTitle>
          <AlertDialogDescription>{question.text}</AlertDialogDescription>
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
                <Trans>Named after the thread: “{title}”</Trans>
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
        <div className='flex flex-col gap-3'>
          <Label className='flex items-start gap-2 font-normal'>
            <Checkbox
              checked={deletesWorktree}
              onCheckedChange={(checked) => setDeletesWorktree(checked === true)}
              className='mt-0.5'
            />
            <span className='flex flex-col gap-0.5'>
              <Trans>Delete the worktree</Trans>
              <span className='text-xs text-muted-foreground'>{afterwardsNote(sharers.length)}</span>
              {deletesWorktree && ignored !== null ? <span className='text-xs text-warn'>{ignored}</span> : null}
            </span>
          </Label>
          <Label className={cn('flex items-start gap-2 font-normal', !deletesWorktree && 'opacity-50')}>
            <Checkbox
              checked={deletesWorktree && deletesBranch}
              disabled={!deletesWorktree}
              onCheckedChange={(checked) => setDeletesBranch(checked === true)}
              className='mt-0.5'
            />
            <span className='flex flex-col gap-0.5'>
              <Trans>Delete the branch</Trans>
              <span className='text-xs text-muted-foreground'>
                {!deletesWorktree ? (
                  <Trans>The worktree still has the branch checked out.</Trans>
                ) : deletesBranch ? (
                  <Trans>
                    The branch <span className='font-mono'>{branch}</span> is deleted after the merge.
                  </Trans>
                ) : unmerged === null ? (
                  <Trans>
                    The branch <span className='font-mono'>{branch}</span> is kept.
                  </Trans>
                ) : (
                  <Trans>
                    The branch <span className='font-mono'>{branch}</span> is kept with its{' '}
                    <Plural value={unmerged} one='# commit' other='# commits' />.
                  </Trans>
                )}
              </span>
            </span>
          </Label>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button disabled={isBusy} onClick={() => void handleMerge()}>
            <GitMergeIcon />
            <Trans>Merge</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const DeleteThreadWorktreeDialog = ({ thread, onClose }: DialogProps) => {
  const sharers = useSharers(thread)
  const root = useProjectPath(thread)

  return (
    <DeleteDialog
      root={root}
      path={thread.worktree?.path ?? null}
      base={thread.worktree?.base ?? null}
      branch={thread.worktree?.branch ?? ''}
      threads={sharers}
      onDelete={(force) => deleteThreadWorktree(thread.id, force)}
      onClose={onClose}
    />
  )
}

type DeleteUnusedDialogProps = { project: Project; entry: UnusedWorktree; onClose: () => void }

const DeleteUnusedDialog = ({ project, entry, onClose }: DeleteUnusedDialogProps) => (
  <DeleteDialog
    root={project.path}
    path={entry.path}
    base={null}
    branch={entry.branch}
    threads={[]}
    onDelete={(force) => deleteListedWorktree(project, entry, force)}
    onClose={onClose}
  />
)

type DeleteDialogProps = {
  root: string | null
  path: string | null
  base: string | null
  branch: string | null
  threads: Array<Thread>
  onDelete: (force: boolean) => Promise<boolean>
  onClose: () => void
}

const DeleteDialog = ({ root, path, base, branch, threads, onDelete, onClose }: DeleteDialogProps) => {
  const [state, setState] = useState<WorktreeState | null>(null)
  const [isLoaded, setIsLoaded] = useState(false)
  const [isConfirming, setIsConfirming] = useState(false)
  const [isBusy, setIsBusy] = useState(false)

  useEffect(() => {
    let isCurrent = true
    void readWorktreeState(root, path, base).then((next) => {
      if (!isCurrent) return
      setState(next)
      setIsLoaded(true)
    })
    return () => {
      isCurrent = false
    }
  }, [root, path, base])

  useCatalog()

  const uncommitted = state?.uncommitted ?? 0
  const needsSecondConfirm = uncommitted > 0 && !isConfirming

  const handleDelete = async () => {
    if (needsSecondConfirm) {
      setIsConfirming(true)
      return
    }
    setIsBusy(true)
    const deleted = await onDelete(uncommitted > 0)
    setIsBusy(false)
    if (deleted) onClose()
  }

  const isRunning = threads.some((thread) => thread.turnStartedAt !== null)
  const { title, lines, confirm } = removalQuestion({ state, branch, threads })
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className='flex flex-col gap-2'>
            {lines.map(({ text, isWarning }) => (
              <span key={text} className={cn(isWarning && 'text-warn')}>
                {text}
              </span>
            ))}
            {isConfirming ? <span className='font-medium text-destructive'>{confirm}</span> : null}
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
