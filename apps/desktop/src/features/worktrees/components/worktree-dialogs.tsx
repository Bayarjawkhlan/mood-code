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
import { cn } from '@/lib/utils'
import { GitMergeIcon } from 'lucide-react'
import { afterwardsNote, mergeQuestion, mergeRemovalBlock, removalQuestion } from '../questions'
import { useWorktreeDialog } from '../store'
import { threadsOn, worktreeTarget } from '../targets'
import type { UnusedWorktree } from '../types'
import { deleteListedWorktree, deleteThreadWorktree, ignoredLabel, mergeWorktree, readWorktree } from '../utils'
import type { WorktreeReading } from '../utils'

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
  const [wantsDelete, setWantsDelete] = useState(true)
  const [deletesBranch, setDeletesBranch] = useState(false)
  const [isBusy, setIsBusy] = useState(false)

  const root = useProjectPath(thread)
  const path = thread.worktree?.path ?? null
  const target = thread.worktree ? worktreeTarget(thread.worktree) : null
  const base = thread.worktree?.base ?? ''
  const branch = thread.worktree?.branch ?? ''
  const { reading } = useReading({ root, path, target, base, branch })
  const state = reading?.state ?? null
  const block = mergeRemovalBlock(state, branch)
  const deletesWorktree = wantsDelete && block === null

  const handleMerge = async () => {
    setIsBusy(true)
    const merged = await mergeWorktree(thread.id, mode === 'squash')
    if (merged && deletesWorktree) await deleteThreadWorktree(thread.id, false, { keepBranch: !deletesBranch })
    setIsBusy(false)
    if (merged) onClose()
  }

  const unmerged = state?.unmerged ?? null
  const ignored = state ? ignoredLabel(state.ignored) : null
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
              disabled={block !== null}
              onCheckedChange={(checked) => setWantsDelete(checked === true)}
              className='mt-0.5'
            />
            <span className='flex flex-col gap-0.5'>
              <Trans>Delete the worktree</Trans>
              <span className='text-xs text-muted-foreground'>{block ?? afterwardsNote(sharers.length)}</span>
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
      target={thread.worktree ? worktreeTarget(thread.worktree) : null}
      base={thread.worktree?.base ?? null}
      branch={thread.worktree?.branch ?? ''}
      threads={sharers}
      onDelete={({ force, shown }) => deleteThreadWorktree(thread.id, force, { shown })}
      onClose={onClose}
    />
  )
}

type DeleteUnusedDialogProps = { project: Project; entry: UnusedWorktree; onClose: () => void }

const DeleteUnusedDialog = ({ project, entry, onClose }: DeleteUnusedDialogProps) => (
  <DeleteDialog
    root={project.path}
    path={entry.path}
    target={entry.path}
    base={null}
    branch={entry.branch}
    threads={[]}
    onDelete={(agreed) => deleteListedWorktree(project, entry, agreed)}
    onClose={onClose}
  />
)

type Place = {
  root: string | null
  path: string | null
  target: string | null
  base: string | null
  branch: string | null
}

const useReading = ({ root, path, target, base, branch }: Place) => {
  const [reading, setReading] = useState<WorktreeReading | null>(null)
  const [check, setCheck] = useState(0)
  const [checked, setChecked] = useState<number | null>(null)

  useEffect(() => {
    let isCurrent = true
    void readWorktree(root, { path, target, base, branch }).then((next) => {
      if (!isCurrent) return
      setReading(next)
      setChecked(check)
    })
    return () => {
      isCurrent = false
    }
  }, [root, path, target, base, branch, check])

  const readAgain = () => setCheck((current) => current + 1)
  return { reading, isReading: checked !== check, readAgain }
}

type DeleteDialogProps = Place & {
  threads: Array<Thread>
  onDelete: (agreed: { force: boolean; shown: string | null }) => Promise<boolean>
  onClose: () => void
}

const DeleteDialog = ({ root, path, target, base, branch, threads, onDelete, onClose }: DeleteDialogProps) => {
  const { reading, isReading, readAgain } = useReading({ root, path, target, base, branch })
  const [isConfirming, setIsConfirming] = useState(false)
  const [isBusy, setIsBusy] = useState(false)

  useCatalog()

  const state = reading?.state ?? null
  const problem = reading?.problem ?? null
  const unmerged = base === null || !state?.exists ? 0 : state.unmerged
  const { title, lines, confirm } = removalQuestion({ state, problem, branch, unmerged, threads })
  const uncommitted = state?.uncommitted ?? 0
  const losesWork = uncommitted > 0 || (state?.loose.count ?? 0) > 0

  const handleDelete = async () => {
    if (confirm !== null && !isConfirming) {
      setIsConfirming(true)
      return
    }
    setIsBusy(true)
    const deleted = await onDelete({ force: uncommitted > 0, shown: reading?.fingerprint ?? null })
    setIsBusy(false)
    if (deleted) {
      onClose()
      return
    }
    // It may have been kept because it changed, so what is asked has to be true again.
    setIsConfirming(false)
    readAgain()
  }

  const isRunning = threads.some((thread) => thread.turnStartedAt !== null)
  const canDelete = !isReading && problem === null && !isBusy && !isRunning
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
          <Button variant='destructive' disabled={!canDelete} onClick={() => void handleDelete()}>
            {isConfirming && losesWork ? <Trans>Delete and lose changes</Trans> : <Trans>Delete worktree</Trans>}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
