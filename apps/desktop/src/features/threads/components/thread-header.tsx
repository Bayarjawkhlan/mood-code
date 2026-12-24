import { Trans, useLingui } from '@lingui/react/macro'
import { Link, useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useWorkspace } from '@/features/workspace/store'
import type { SubThread } from '@/features/workspace/types'
import { runningSubagents, useThreadLocation } from '@/features/workspace/utils'
import { WorktreeBadge } from '@/features/worktrees/components/worktree-badge'
import { shownWorktree } from '@/features/worktrees/targets'
import { cn } from '@/lib/utils'
import { BotIcon, ChevronDownIcon, ChevronLeftIcon, MessageCircleQuestionIcon, MessageSquareIcon } from 'lucide-react'
import { SubThreadStatusBadge } from './sub-thread-status'
import { ThreadActionsMenu } from './thread-actions-menu'

type ThreadHeaderProps = {
  threadId: string
  subThreads: Array<SubThread>
  subThreadId?: string
  className?: string
  onFork?: () => void
}

export const ThreadHeader = ({ threadId, subThreads, subThreadId, className, onFork }: ThreadHeaderProps) => {
  const { t } = useLingui()
  const navigate = useNavigate()

  const location = useThreadLocation(threadId)
  const worktree = useWorkspace((state) => {
    const thread = state.threads.find((item) => item.id === threadId)
    return thread && shownWorktree(thread)
  })

  const current = subThreads.find((sub) => sub.id === subThreadId)
  const count = subThreads.length
  const running = runningSubagents({ subThreads })
  const subThreadsLabel =
    count === 0
      ? t`No sub-threads`
      : running > 0
        ? t`Sub-threads · ${count} · ${running} running`
        : t`Sub-threads · ${count}`
  return (
    <div className={cn('flex h-9 shrink-0 items-center gap-1 px-3', className)}>
      {current ? (
        <Button variant='ghost' size='xs' asChild className='text-muted-foreground'>
          <Link to='/threads/$threadId' params={{ threadId }} className='text-[0.8125rem]'>
            <ChevronLeftIcon />
            <Trans>Main chat</Trans>
          </Link>
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant='ghost'
            size='xs'
            disabled={count === 0}
            className='min-w-0 shrink text-[0.8125rem] text-muted-foreground'
          >
            <span className='truncate'>{subThreadsLabel}</span>
            {count > 0 ? <ChevronDownIcon /> : null}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='start' className='w-80'>
          <DropdownMenuItem onSelect={() => void navigate({ to: '/threads/$threadId', params: { threadId } })}>
            <MessageSquareIcon />
            <span className='truncate'>
              <Trans>Main chat</Trans>
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>
              <Trans>Sub-threads</Trans>
            </DropdownMenuLabel>
            {subThreads.map((sub) => {
              const Icon = sub.kind === 'side' ? MessageCircleQuestionIcon : BotIcon
              return (
                <DropdownMenuItem
                  key={sub.id}
                  onSelect={() =>
                    void navigate({
                      to: '/threads/$threadId/$subThreadId',
                      params: { threadId, subThreadId: sub.id }
                    })
                  }
                >
                  <Icon />
                  <span className='min-w-0 flex-1 truncate'>{sub.title}</span>
                  <SubThreadStatusBadge status={sub.status} />
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className='flex-1' />
      {worktree ? <WorktreeBadge worktree={worktree} className='max-w-48 px-1' /> : null}
      <ThreadActionsMenu threadId={threadId} location={location} onFork={onFork} />
    </div>
  )
}
