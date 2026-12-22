import { Trans } from '@lingui/react/macro'
import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel } from '@/components/ui/dropdown-menu'
import { revealInFinder } from '@/features/files/utils'
import { useNewThread } from '@/features/new-thread/store'
import { useWorkspace } from '@/features/workspace/store'
import type { ThreadWorktree } from '@/features/workspace/types'
import { FolderGit2Icon, FolderOpenIcon, GitMergeIcon, GitPullRequestIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useWorktreeDialog } from '../store'
import { isMade } from '../targets'
import { createWorktreePullRequest } from '../utils'

type WorktreeItemsProps = { threadId: string; worktree: ThreadWorktree; isRunning: boolean }

const useActions = ({ threadId, worktree }: WorktreeItemsProps) => {
  const open = useWorktreeDialog((state) => state.open)
  const { path } = worktree
  return {
    path,
    newThread: () => {
      const projectId = useWorkspace.getState().threads.find((thread) => thread.id === threadId)?.projectId
      if (projectId && isMade(worktree)) {
        useNewThread.getState().open(projectId, null, { kind: 'existing', worktree })
      }
    },
    merge: () => open({ kind: 'merge', threadId }),
    pullRequest: () => createWorktreePullRequest(threadId),
    reveal: () => path && revealInFinder(path),
    remove: () => open({ kind: 'delete', threadId })
  }
}

export const WorktreeDropdownItems = (props: WorktreeItemsProps) => {
  const actions = useActions(props)

  const { base } = props.worktree
  const hasFolder = actions.path !== null
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel className='label'>
        <Trans>Worktree</Trans>
      </DropdownMenuLabel>
      <DropdownMenuItem disabled={!hasFolder} onSelect={actions.newThread}>
        <PlusIcon />
        <Trans>New thread in this worktree</Trans>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!hasFolder || props.isRunning} onSelect={actions.merge}>
        <GitMergeIcon />
        <span className='min-w-0 flex-1 truncate'>
          <Trans>Merge into {base}…</Trans>
        </span>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!hasFolder} onSelect={actions.pullRequest}>
        <GitPullRequestIcon />
        <Trans>Create pull request</Trans>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!hasFolder} onSelect={actions.reveal}>
        <FolderOpenIcon />
        <Trans>Open worktree in Finder</Trans>
      </DropdownMenuItem>
      <DropdownMenuItem variant='destructive' disabled={props.isRunning} onSelect={actions.remove}>
        <Trash2Icon />
        <Trans>Delete worktree…</Trans>
      </DropdownMenuItem>
    </DropdownMenuGroup>
  )
}

export const WorktreeContextItems = (props: WorktreeItemsProps) => {
  const actions = useActions(props)

  const { base } = props.worktree
  const hasFolder = actions.path !== null
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <FolderGit2Icon />
        <Trans>Worktree</Trans>
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className='min-w-56'>
        <ContextMenuItem disabled={!hasFolder} onSelect={actions.newThread}>
          <PlusIcon />
          <Trans>New thread in this worktree</Trans>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasFolder || props.isRunning} onSelect={actions.merge}>
          <GitMergeIcon />
          <span className='min-w-0 flex-1 truncate'>
            <Trans>Merge into {base}…</Trans>
          </span>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasFolder} onSelect={actions.pullRequest}>
          <GitPullRequestIcon />
          <Trans>Create pull request</Trans>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasFolder} onSelect={actions.reveal}>
          <FolderOpenIcon />
          <Trans>Open worktree in Finder</Trans>
        </ContextMenuItem>
        <ContextMenuItem variant='destructive' disabled={props.isRunning} onSelect={actions.remove}>
          <Trash2Icon />
          <Trans>Delete worktree…</Trans>
        </ContextMenuItem>
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}
