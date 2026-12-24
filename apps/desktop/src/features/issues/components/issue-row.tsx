import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { KeyboardEvent } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import type { IssueLabel, IssueState } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { MessageSquareIcon } from 'lucide-react'
import { ISSUE_ROW } from '../constants'
import { IssueStateIcon } from './issue-state-icon'
import { LabelChip } from './label-chip'

type IssueRowProps = {
  issue: { title: string; state: IssueState; labels: Array<IssueLabel>; comments: number }
  // Its number or key, as it is spoken: "#12" or "ENG-12".
  name: string
  line: string
  isSelected: boolean
  // Left out where an issue cannot become a job.
  pick?: { isPicked: boolean; isOnBoard: boolean; isLocked: boolean; onPick: (isPicked: boolean) => void }
  onSelect: () => void
}

export const IssueRow = ({ issue, name, line, isSelected, pick, onSelect }: IssueRowProps) => {
  const { t } = useLingui()

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== ' ' || !pick) return
    event.preventDefault()
    if (!pick.isOnBoard && !pick.isLocked) pick.onPick(!pick.isPicked)
  }

  const { comments } = issue
  return (
    <li className={cn('flex items-start border-b', isSelected && 'bg-accent')}>
      {pick ? (
        <Checkbox
          checked={pick.isPicked}
          disabled={pick.isOnBoard || pick.isLocked}
          aria-label={t`Pick ${name} as a job`}
          onCheckedChange={(checked) => pick.onPick(checked === true)}
          className='mt-3 ml-4'
        />
      ) : null}
      <button
        type='button'
        {...{ [ISSUE_ROW]: '' }}
        aria-current={isSelected ? 'true' : undefined}
        onClick={onSelect}
        onKeyDown={handleKeyDown}
        className='flex min-w-0 flex-1 items-start gap-2.5 px-4 py-2.5 text-left focus-ring hover:bg-accent/60'
      >
        <IssueStateIcon state={issue.state} className='mt-0.5 size-4 shrink-0' />
        <span className='flex min-w-0 flex-1 flex-col gap-1'>
          <span className='flex min-w-0 flex-wrap items-center gap-1.5'>
            <span className='min-w-0 font-medium wrap-anywhere text-foreground'>{issue.title}</span>
            {issue.labels.map((label) => (
              <LabelChip key={label.name} label={label} />
            ))}
          </span>
          <span className='text-xs text-muted-foreground'>
            {line}
            {pick?.isOnBoard ? ` · ${t`on the board`}` : null}
          </span>
        </span>
        {comments > 0 ? (
          <span
            aria-label={plural(comments, { one: '# comment', other: '# comments' })}
            className='flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums'
          >
            <MessageSquareIcon className='size-3.5' />
            {comments}
          </span>
        ) : null}
      </button>
    </li>
  )
}
