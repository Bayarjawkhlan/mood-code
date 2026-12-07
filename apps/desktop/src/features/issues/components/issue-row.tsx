import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { MessageSquareIcon } from 'lucide-react'

import type { IssueSummary } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { timeAgo } from '../utils'
import { IssueStateIcon } from './issue-state-icon'
import { LabelChip } from './label-chip'

type IssueRowProps = { issue: IssueSummary; isSelected: boolean; now: number; onSelect: () => void }

export const IssueRow = ({ issue, isSelected, now, onSelect }: IssueRowProps) => {
  const { t } = useLingui()
  const { author, comments, number } = issue
  const age = timeAgo(issue.updatedAt, now)
  return (
    <li>
      <button
        type="button"
        aria-current={isSelected ? 'true' : undefined}
        onClick={onSelect}
        className={cn(
          'focus-ring flex w-full items-start gap-2.5 border-b px-4 py-2.5 text-left hover:bg-accent/60',
          isSelected && 'bg-accent'
        )}
      >
        <IssueStateIcon state={issue.state} className="mt-0.5 size-4 shrink-0" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="min-w-0 font-medium text-foreground">{issue.title}</span>
            {issue.labels.map((label) => (
              <LabelChip key={label.name} label={label} />
            ))}
          </span>
          <span className="text-xs text-muted-foreground">
            {author ? t`#${number} by ${author} · updated ${age}` : t`#${number} · updated ${age}`}
          </span>
        </span>
        {comments > 0 ? (
          <span
            aria-label={plural(comments, { one: '# comment', other: '# comments' })}
            className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums"
          >
            <MessageSquareIcon className="size-3.5" />
            {comments}
          </span>
        ) : null}
      </button>
    </li>
  )
}
