import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { useLayout } from '@/features/shell/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ThreadContextMenu } from '@/features/sidebar/components/thread-context-menu'
import { ThreadCardButton } from '@/features/threads/components/thread-card-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { useThreadLocation } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { XIcon } from 'lucide-react'
import { useSplits } from '../store'
import type { Split } from '../types'

type SplitHeaderProps = { split: Split; index: number; isFocused: boolean; canClose: boolean }

export const SplitHeader = ({ split, index, isFocused, canClose }: SplitHeaderProps) => {
  const { t } = useLingui()

  const thread = useWorkspace((state) => state.threads.find((item) => item.id === split.threadId))
  const location = useThreadLocation(split.threadId)
  const hasCardButton = useLayout((state) => state.threadCardOverflow.includes(split.threadId))
  const close = useSplits((state) => state.close)

  if (!thread) return null

  const sub = split.subId === null ? undefined : thread.subThreads.find((item) => item.id === split.subId)
  const current = isFocused ? 'text-foreground' : 'text-muted-foreground'
  return (
    <ThreadContextMenu thread={thread}>
      <div className='group/split-header flex h-9 shrink-0 items-center gap-1 border-b pr-1.5 pl-3'>
        <span className='flex min-w-0 flex-1 items-center gap-1.5 text-[0.8125rem]'>
          <ProjectAvatar project={location?.project ?? null} size='sm' />
          {/* The project name gives way first, so the title stays readable in a narrow split. */}
          <span className='min-w-4 shrink-[1000] truncate text-muted-foreground'>
            {location?.name ?? t`No project`}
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
            <span className={cn('min-w-0 truncate font-medium', current)}>{thread.title}</span>
          )}
        </span>
        {hasCardButton && !sub ? <ThreadCardButton threadId={thread.id} /> : null}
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
