import { plural } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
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
import { Button } from '@/components/ui/button'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import type { WorktreeEntry } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { RefreshCwIcon } from 'lucide-react'
import type { ListedWorktree } from '../listing'
import { isClean, isUnreadable, listWorktrees } from '../listing'
import { removeSettledWorktrees, toastRemoved } from '../settled'
import { useWorktreeDialog } from '../store'
import { isDone, isSettledTarget, threadsOn, unusedTargets } from '../targets'
import { ignoredLabel, isProtected, onProtectionChange, uncommittedLabel } from '../utils'

const removableTargets = (listed: ReadonlyArray<ListedWorktree>) => {
  const { threads } = useWorkspace.getState()
  return listed
    .filter(({ entry }) => isClean(entry) && isSettledTarget(threads, entry.path) && !isProtected(entry.path))
    .map(({ entry }) => entry.path)
}

export const WorktreeList = () => {
  const { t } = useLingui()
  const location = useSettings((state) => state.worktreeLocation)
  const isDialogOpen = useWorktreeDialog((state) => state.request !== null)

  const hidden = useWorkspace(useShallow((state) => unusedTargets(state.threads)))

  const [all, setAll] = useState<Array<ListedWorktree> | null>(null)
  const [isConfirming, setIsConfirming] = useState(false)
  const [isBusy, setIsBusy] = useState(false)

  const load = useCallback(
    () => listWorktrees(localProjects(useWorkspace.getState().projects), location).then(setAll),
    [location]
  )

  // Loads again when the delete dialog closes, which is where a row's Remove… ends up.
  useEffect(() => {
    if (!isDialogOpen) void load()
  }, [load, isDialogOpen])

  const listed = all?.filter(({ entry }) => !hidden.includes(entry.path)) ?? null
  // A string, because a snapshot has to be the same value while nothing changed.
  const removablePaths = useSyncExternalStore(onProtectionChange, () =>
    JSON.stringify(listed ? removableTargets(listed) : [])
  )
  const removable: Array<string> = JSON.parse(removablePaths)

  const handleRemoveAll = async () => {
    setIsBusy(true)
    const { removed, failed } = await removeSettledWorktrees(removable)
    if (removed.length > 0) toastRemoved(removed.length)
    await load()
    if (!failed) setIsConfirming(false)
    setIsBusy(false)
  }

  const count = removable.length
  return (
    <section className='flex flex-col gap-2'>
      <div className='flex items-center gap-2'>
        <h3 className='flex-1 label'>
          <Trans>All worktrees</Trans>
        </h3>
        <IconTooltip label={t`Refresh`}>
          <Button variant='ghost' size='icon-xs' aria-label={t`Refresh`} onClick={() => void load()}>
            <RefreshCwIcon />
          </Button>
        </IconTooltip>
        <Button variant='outline' size='xs' disabled={count === 0 || isBusy} onClick={() => setIsConfirming(true)}>
          {count === 0 ? <Trans>Remove all settled</Trans> : <Trans>Remove all settled ({count})</Trans>}
        </Button>
      </div>
      <div className='settings-rows'>
        {listed === null ? (
          <p className='px-4 py-3 text-xs text-muted-foreground'>
            <Trans>Looking for worktrees…</Trans>
          </p>
        ) : listed.length === 0 ? (
          <p className='px-4 py-3 text-xs text-muted-foreground'>
            <Trans>No worktrees made by Mood Code.</Trans>
          </p>
        ) : (
          listed.map((item) => <WorktreeListRow key={item.entry.path} listed={item} />)
        )}
      </div>
      <AlertDialog open={isConfirming} onOpenChange={setIsConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Plural value={count} one='Remove # settled worktree?' other='Remove # settled worktrees?' />
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                Only worktrees without uncommitted changes, commits that are not pushed or ignored files that would be
                lost are removed. Branches are kept. The threads stay, and one you continue gets its worktree again, but
                their files can no longer be rolled back.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction
              variant='destructive'
              disabled={isBusy || count === 0}
              onClick={(event) => {
                event.preventDefault()
                void handleRemoveAll()
              }}
            >
              <Trans>Remove</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

const unpushedLabel = (count: number) => plural(count, { one: '# commit not pushed', other: '# commits not pushed' })

const WorktreeListRow = ({ listed: { project, entry } }: { listed: ListedWorktree }) => {
  const { t } = useLingui()
  const threads = useWorkspace(useShallow((state) => threadsOn(state.threads, entry.path)))
  const openDialog = useWorktreeDialog((state) => state.open)

  const handleRemove = () => {
    const [owner] = threads
    openDialog(owner ? { kind: 'delete', threadId: owner.id } : { kind: 'deleteUnused', project, entry })
  }

  const settled = threads.filter(isDone).length
  const running = threads.find((thread) => thread.turnStartedAt !== null)?.title
  const blocked =
    running !== undefined
      ? t`“${running}” is running here.`
      : settled < threads.length
        ? t`Settle all its threads to remove it.`
        : null
  const name = entry.branch ?? t`Detached HEAD`
  const total = threads.length
  return (
    <div className='flex items-center gap-3 px-4 py-2.5'>
      <ProjectAvatar project={project} size='sm' />
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <span className='truncate font-mono text-xs text-foreground' title={entry.path}>
          {name}
        </span>
        <span className='truncate text-xs text-muted-foreground'>
          {project.name} ·{' '}
          {total === 0 ? (
            <Trans>no threads</Trans>
          ) : (
            <Trans>
              <Plural value={total} one='# thread' other='# threads' />, {settled} settled
            </Trans>
          )}
        </span>
        {blocked ? <span className='truncate text-xs text-muted-foreground'>{blocked}</span> : null}
      </div>
      <WorktreeStateLabel entry={entry} />
      <Button
        variant='outline'
        size='xs'
        aria-label={t`Remove ${name}…`}
        disabled={blocked !== null}
        onClick={handleRemove}
      >
        <Trans>Remove…</Trans>
      </Button>
    </div>
  )
}

const WorktreeStateLabel = ({ entry }: { entry: WorktreeEntry }) => {
  const { t } = useLingui()

  const ignored = ignoredLabel(entry.ignored)
  const parts = entry.missing
    ? [t`Folder missing`]
    : isUnreadable(entry)
      ? [t`Could not be read`]
      : [
          ...(entry.uncommitted > 0 ? [uncommittedLabel(entry.uncommitted)] : []),
          ...(entry.unpushed > 0 ? [unpushedLabel(entry.unpushed)] : []),
          ...(ignored === null ? [] : [ignored])
        ]
  return (
    <span
      className={cn(
        'flex shrink-0 flex-col items-end text-right text-xs',
        parts.length > 0 ? 'text-warn' : 'text-muted-foreground'
      )}
    >
      {parts.length > 0 ? parts.map((part) => <span key={part}>{part}</span>) : <Trans>Clean</Trans>}
    </span>
  )
}
