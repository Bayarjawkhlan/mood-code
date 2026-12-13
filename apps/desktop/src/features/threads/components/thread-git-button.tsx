import { Trans, useLingui } from '@lingui/react/macro'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatCount } from '@/features/git/utils'
import { toggleThreadGit, useShowsThreadGit } from '@/features/right-sidebar/utils'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { useCommandKeys } from '@/features/shortcuts/store'
import type { GitDiffSummary } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { GitBranchIcon } from 'lucide-react'

type ThreadGitButtonProps = {
  threadId: string
  branch: string | null
  isWorktree: boolean
  summary: GitDiffSummary | null
}

export const ThreadGitButton = ({ threadId, branch, isWorktree, summary }: ThreadGitButtonProps) => {
  const { t } = useLingui()
  const keys = useCommandKeys('view.sourceControl')
  const isPressed = useShowsThreadGit(threadId)

  const where =
    branch === null ? (
      <Trans>Opens the right sidebar on Git, set to where this thread works: the project folder.</Trans>
    ) : isWorktree ? (
      <Trans>
        Opens the right sidebar on Git, set to where this thread works: <span className='font-mono'>{branch}</span> in
        its own worktree.
      </Trans>
    ) : (
      <Trans>
        Opens the right sidebar on Git, set to where this thread works: <span className='font-mono'>{branch}</span> in
        the project folder.
      </Trans>
    )
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type='button'
          aria-label={t`Git for this thread`}
          aria-pressed={isPressed}
          onClick={() => toggleThreadGit(threadId)}
          className={cn(
            'flex h-7 shrink-0 items-center gap-1.5 rounded-[3px] border border-line px-2 text-[12px] text-fg2 focus-ring hover:bg-raise hover:text-foreground',
            isPressed && 'border-line2 bg-raise text-foreground'
          )}
        >
          <GitBranchIcon aria-hidden className='size-3.5' />
          <Trans>Git</Trans>
          {summary && (summary.added > 0 || summary.removed > 0) ? (
            <span className='flex gap-1 font-mono text-[11.5px] tabular-nums'>
              <span className='text-diff-added'>+{formatCount(summary.added)}</span>
              <span className='text-diff-deleted'>−{formatCount(summary.removed)}</span>
            </span>
          ) : null}
        </button>
      </TooltipTrigger>
      <TooltipContent side='bottom' className='flex max-w-72 flex-col items-start gap-1 py-2 text-left'>
        <span className='flex w-full items-center gap-3'>
          <span className='flex-1 font-medium'>
            <Trans>Git for this thread</Trans>
          </span>
          {keys ? <ComboKeys combo={keys} /> : null}
        </span>
        <span className='text-muted-foreground'>{where}</span>
      </TooltipContent>
    </Tooltip>
  )
}
