import { useLingui } from '@lingui/react/macro'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { ThreadWorktree } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { FolderGit2Icon } from 'lucide-react'

type WorktreeBadgeProps = { worktree: ThreadWorktree; className?: string }

export const WorktreeBadge = ({ worktree, className }: WorktreeBadgeProps) => {
  const { t } = useLingui()

  const { branch, base } = worktree
  const label = worktree.path === null ? t`New worktree from ${base}, made on the first send` : t`Worktree on ${branch}`
  return (
    <IconTooltip label={label}>
      <span
        aria-label={label}
        className={cn(
          'pointer-events-auto relative flex min-w-0 shrink items-center gap-1 text-muted-foreground',
          className
        )}
      >
        <FolderGit2Icon aria-hidden className='size-3 shrink-0' />
        <span className='truncate font-mono text-[0.6875rem]'>{branch}</span>
      </span>
    </IconTooltip>
  )
}
