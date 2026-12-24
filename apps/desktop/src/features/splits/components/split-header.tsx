import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { useCheckoutInfo } from '@/features/git/utils'
import { useCapabilities } from '@/features/models/store'
import { latestPullRequest, useBranchPullRequest } from '@/features/pull-requests/utils'
import { useSettings } from '@/features/settings/store'
import { BarButton } from '@/features/shell/components/bar-button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ThreadContextMenu } from '@/features/sidebar/components/thread-context-menu'
import { SubThreadsButton } from '@/features/threads/components/sub-threads-button'
import { ThreadActionsMenu } from '@/features/threads/components/thread-actions-menu'
import { BranchChip, PullRequestChip } from '@/features/threads/components/thread-chips'
import { ThreadGitButton } from '@/features/threads/components/thread-git-button'
import { useForkThread, useRollBack } from '@/features/threads/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { useThreadLocation } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { GitForkIcon, RewindIcon, XIcon } from 'lucide-react'
import { useSplits } from '../store'
import type { Split } from '../types'

type SplitHeaderProps = { split: Split; index: number; isFocused: boolean; canClose: boolean }

export const SplitHeader = ({ split, index, isFocused, canClose }: SplitHeaderProps) => {
  const { t } = useLingui()

  const thread = useWorkspace((state) => state.threads.find((item) => item.id === split.threadId))
  const location = useThreadLocation(split.threadId)
  const asked = useWorkspace((state) => state.projects.find((item) => item.id === thread?.asks?.projectId))
  const close = useSplits((state) => state.close)
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))
  const capabilities = useCapabilities(thread?.agent)
  const fork = useForkThread(split.threadId)
  const rollBack = useRollBack(split.threadId)
  const checkout = useCheckoutInfo(location?.root ?? null, thread?.lastTurnEndedAt)
  const branchPullRequest = useBranchPullRequest(location?.root ?? null, thread?.worktree?.branch ?? checkout.branch)

  if (!thread) return null

  const sub = split.subId === null ? undefined : thread.subThreads.find((item) => item.id === split.subId)
  const current = isFocused ? 'text-foreground' : 'text-muted-foreground'
  const worktree = thread.worktree
  const branch = worktree?.branch ?? checkout.branch
  const pullRequest = isGithubOn ? (branchPullRequest ?? latestPullRequest(thread)) : null
  const isRunning = thread.turnStartedAt !== null
  const onFork = capabilities?.fork && thread.environmentId === undefined ? () => void fork(null) : undefined
  const rollBackLabel = capabilities?.rewind ? t`Roll back to start…` : t`Restore files to the start…`
  return (
    <ThreadContextMenu thread={thread}>
      <div
        className={cn(
          'group/split-header relative flex h-9 shrink-0 items-center gap-1 border-b border-line pr-1.5 pl-3',
          canClose && isFocused && 'before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-foreground'
        )}
      >
        <span className='flex min-w-0 flex-1 items-center gap-1.5 text-[0.8125rem]'>
          <ProjectAvatar project={asked ?? location?.project ?? null} size='sm' />
          {/* The project name gives way first, so the title stays readable in a narrow split. */}
          <span className='min-w-4 shrink-[1000] truncate text-muted-foreground'>
            {asked?.name ?? location?.name ?? t`No project`}
          </span>
          <span className='shrink-0 text-muted-foreground/60'>/</span>
          {sub ? (
            <>
              <Link
                to='/threads/$threadId'
                params={{ threadId: thread.id }}
                className='min-w-4 shrink-[10] truncate text-muted-foreground hover:text-foreground'
              >
                {thread.title}
              </Link>
              <span className='shrink-0 text-muted-foreground/60'>/</span>
              <span className={cn('min-w-0 truncate font-medium', current)}>
                {sub.kind === 'side' ? <Trans>Side question</Trans> : sub.title}
              </span>
            </>
          ) : (
            <>
              <span className={cn('min-w-8 truncate font-medium', current)}>{thread.title}</span>
              {branch && !worktree?.unused ? (
                <BranchChip
                  branch={branch}
                  isWorktree={worktree !== undefined}
                  isPending={worktree !== undefined && worktree.path === null}
                  base={worktree?.base ?? null}
                />
              ) : null}
              {pullRequest ? (
                <PullRequestChip pullRequest={pullRequest} checks={branchPullRequest?.checks ?? null} />
              ) : null}
            </>
          )}
        </span>
        {sub ? null : (
          <>
            <SubThreadsButton threadId={thread.id} subThreads={thread.subThreads} />
            {location ? (
              <ThreadGitButton
                threadId={thread.id}
                branch={branch}
                isWorktree={worktree?.path != null}
                summary={checkout.summary}
              />
            ) : null}
            {onFork ? (
              <BarButton label={t`Fork thread`} onClick={onFork}>
                <GitForkIcon />
              </BarButton>
            ) : null}
            {rollBack ? (
              <BarButton label={rollBackLabel} disabled={isRunning} onClick={rollBack}>
                <RewindIcon />
              </BarButton>
            ) : null}
            <ThreadActionsMenu threadId={thread.id} location={location} onFork={onFork} />
          </>
        )}
        {canClose ? (
          <IconTooltip label={t`Close split`} command='thread.closeSplit'>
            <button
              type='button'
              aria-label={t`Close split`}
              onClick={() => close(index)}
              className='icon-action opacity-0 group-focus-within/split-header:opacity-100 group-hover/split-header:opacity-100'
            >
              <XIcon />
            </button>
          </IconTooltip>
        ) : null}
      </div>
    </ThreadContextMenu>
  )
}
