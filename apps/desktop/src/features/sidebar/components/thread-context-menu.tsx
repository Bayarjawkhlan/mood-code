import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { useNavigate, useParams } from '@tanstack/react-router'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { makeJobOfThread, useThreadJobState } from '@/features/jobs/utils'
import { useCapabilities } from '@/features/models/store'
import { SubThreadContextItems } from '@/features/orchestration/components/sub-thread-menu-items'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import { useSplits } from '@/features/splits/store'
import { useHasRoomForSplit, useIsThreadInSplit } from '@/features/splits/utils'
import { useTitleRequests } from '@/features/threads/store'
import { newTitleState, writeNewTitle } from '@/features/threads/titles'
import { forkThread, simulateUsageLimit, useRollBack } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { setThreadPinned, setThreadUnread, settleThread } from '@/features/workspace/utils'
import { WorktreeContextItems } from '@/features/worktrees/components/worktree-menu-items'
import { isMade } from '@/features/worktrees/targets'
import { ipc } from '@/lib/ipc'
import {
  AlarmClockIcon,
  ArchiveIcon,
  CheckIcon,
  Columns2Icon,
  FolderIcon,
  GaugeIcon,
  GitBranchIcon,
  GitForkIcon,
  HistoryIcon,
  MailIcon,
  MailOpenIcon,
  PinIcon,
  PinOffIcon,
  RotateCcwIcon,
  Rows3Icon,
  Settings2Icon,
  SquareKanbanIcon,
  TextCursorInputIcon,
  Trash2Icon
} from 'lucide-react'
import type { PinSpot } from '../pin-place'
import { useRail } from '../store'
import { copyToClipboard, requestArchiveThread, requestDeleteThread } from '../utils'
import { DeleteThreadDialog } from './delete-thread-dialog'
import { PinMoveItems, PinWorktreeItem } from './pin-menu-items'
import { SnoozeContextItems } from './snooze-menu-items'

type ThreadContextMenuProps = {
  thread: Thread
  // For a thread whose worktree has no row of its own to pin it on.
  offersWorktreePin?: boolean
  spot?: PinSpot
  children: React.ReactNode
}

export const ThreadContextMenu = ({ thread, offersWorktreePin = false, spot, children }: ThreadContextMenuProps) => {
  const params = useParams({ strict: false })
  const navigate = useNavigate()
  const { t } = useLingui()

  const projectPath = useWorkspace(
    (state) => state.projects.find((project) => project.id === thread.projectId)?.path ?? null
  )
  const openInSplit = useSplits((state) => state.openInSplit)
  const hasRoomForSplit = useHasRoomForSplit()
  const isInSplit = useIsThreadInSplit(thread.id)
  const openProjectSettings = useSettingsPage((state) => state.openProject)
  const confirmsDelete = useSettings((state) => state.confirmDeleteThread)
  const capabilities = useCapabilities(thread.agent)
  const canFork = capabilities?.fork === true
  const canRewindChat = capabilities?.rewind === true
  const rollBack = useRollBack(thread.id)
  const setRowsDialog = useRail((state) => state.setRowsDialog)
  const jobState = useThreadJobState(thread)
  const isTitleBusy = useTitleRequests((state) => state.byThread[thread.id] !== undefined)

  const [branch, setBranch] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [titleState, setTitleState] = useState<ReturnType<typeof newTitleState>>('none')

  const isRemote = thread.environmentId !== undefined
  const root = isRemote
    ? null
    : (thread.worktree?.path ?? (thread.projectId === null ? thread.scratchPath : projectPath))

  const handleOpenChange = (open: boolean) => {
    if (!open) return
    setTitleState(newTitleState(thread))
    setBranch(null)
    if (root === null) return
    ipc
      .gitBranches(root)
      .then((branches) => setBranch(branches.current))
      .catch(() => setBranch(null))
  }

  const handleOpenInSplit = () => {
    openInSplit(thread.id)
    // On a thread page the splits view moves the URL to the new split itself.
    if (params.threadId === undefined) {
      void navigate({ to: '/threads/$threadId', params: { threadId: thread.id } })
    }
  }

  const handleFork = async () => {
    const forkId = await forkThread(thread.id, null)
    if (forkId) void navigate({ to: '/threads/$threadId', params: { threadId: forkId } })
  }

  const isSettled = thread.settledAt !== null
  const isPinned = thread.pinnedAt !== null && !isSettled
  return (
    <>
      <ContextMenu onOpenChange={handleOpenChange}>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent className='min-w-48'>
          <ContextMenuItem disabled={isInSplit || !hasRoomForSplit} onSelect={handleOpenInSplit}>
            <Columns2Icon />
            <Trans>Open in split</Trans>
            {hasRoomForSplit || isInSplit ? null : (
              <span className='ml-auto pl-3 text-xs text-muted-foreground'>
                <Trans>Not enough room</Trans>
              </span>
            )}
          </ContextMenuItem>
          <ContextMenuItem disabled={root === null} onSelect={() => root && void copyToClipboard(root, t`Path`)}>
            <FolderIcon />
            <Trans>Copy path</Trans>
          </ContextMenuItem>
          <ContextMenuItem
            disabled={branch === null}
            onSelect={() => branch && void copyToClipboard(branch, t`Branch name`)}
          >
            <GitBranchIcon />
            <Trans>Copy branch</Trans>
          </ContextMenuItem>
          <ContextMenuItem
            disabled={thread.projectId === null || isRemote}
            onSelect={() => thread.projectId && openProjectSettings(thread.projectId)}
          >
            <Settings2Icon />
            <Trans>Project settings…</Trans>
          </ContextMenuItem>
          {thread.worktree && !isRemote ? (
            <WorktreeContextItems
              threadId={thread.id}
              worktree={thread.worktree}
              isRunning={thread.turnStartedAt !== null}
            />
          ) : null}
          {isRemote ? null : <SubThreadContextItems thread={thread} />}
          {jobState === 'none' ? null : (
            <ContextMenuItem onSelect={() => makeJobOfThread(thread.id)}>
              <SquareKanbanIcon />
              {jobState === 'is' ? <Trans>Show its job</Trans> : <Trans>Make a job</Trans>}
            </ContextMenuItem>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => setThreadUnread(thread.id, !thread.unread)}>
            {thread.unread ? <MailOpenIcon /> : <MailIcon />}
            {thread.unread ? t`Mark as read` : t`Mark as unread`}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => setThreadPinned(thread.id, !isPinned)}>
            {isPinned ? <PinOffIcon /> : <PinIcon />}
            {isPinned ? t`Unpin thread` : t`Pin thread`}
          </ContextMenuItem>
          {offersWorktreePin && !isRemote && thread.projectId !== null && isMade(thread.worktree) ? (
            <PinWorktreeItem Item={ContextMenuItem} projectId={thread.projectId} worktree={thread.worktree} />
          ) : null}
          {spot ? <PinMoveItems Item={ContextMenuItem} spot={spot} /> : null}
          {titleState === 'none' ? null : (
            <ContextMenuItem
              disabled={titleState === 'blocked' || isTitleBusy}
              onSelect={() => writeNewTitle(thread.id)}
            >
              <TextCursorInputIcon />
              <Trans>Write a new title</Trans>
            </ContextMenuItem>
          )}
          {canFork ? (
            <ContextMenuItem disabled={thread.externalId === null || isRemote} onSelect={() => void handleFork()}>
              <GitForkIcon />
              <Trans>Fork thread</Trans>
            </ContextMenuItem>
          ) : null}
          {rollBack ? (
            <ContextMenuItem disabled={thread.turnStartedAt !== null} onSelect={rollBack}>
              <HistoryIcon />
              {canRewindChat ? <Trans>Roll back to start…</Trans> : <Trans>Restore files to the start…</Trans>}
            </ContextMenuItem>
          ) : null}
          {import.meta.env.DEV && thread.environmentId === undefined ? (
            <ContextMenuItem onSelect={() => simulateUsageLimit(thread.id)}>
              <GaugeIcon />
              <Trans>Simulate a usage limit (development)</Trans>
            </ContextMenuItem>
          ) : null}
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <AlarmClockIcon />
              <Trans>Snooze</Trans>
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className='min-w-56'>
              <SnoozeContextItems threadId={thread.id} />
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuItem onSelect={() => settleThread(thread.id, !isSettled)}>
            {isSettled ? <RotateCcwIcon /> : <CheckIcon />}
            {isSettled ? t`Restore` : t`Settle`}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => setRowsDialog('rows')}>
            <Rows3Icon />
            <Trans>Customize rows…</Trans>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={thread.turnStartedAt !== null} onSelect={() => requestArchiveThread(thread.id)}>
            <ArchiveIcon />
            <Trans>Archive thread</Trans>
          </ContextMenuItem>
          <ContextMenuItem
            variant='destructive'
            onSelect={() => requestDeleteThread(thread.id, () => setDeleting(true))}
          >
            <Trash2Icon />
            {confirmsDelete ? t`Delete thread…` : t`Delete thread`}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <DeleteThreadDialog thread={thread} open={deleting} onOpenChange={setDeleting} />
    </>
  )
}
