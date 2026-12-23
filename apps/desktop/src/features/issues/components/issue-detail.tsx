import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { IssueDetail as Issue } from '@/lib/ipc'
import { ExternalLinkIcon, PlayIcon, SquareKanbanIcon, XIcon } from 'lucide-react'
import { ISSUE_STATE_LABELS } from '../constants'
import { formatDate } from '../utils'
import { IssueMarkdown } from './issue-markdown'
import { IssueStateIcon } from './issue-state-icon'
import { LabelChip } from './label-chip'

type Load = { number: number } & (
  | { status: 'loading' }
  | { status: 'ready'; issue: Issue }
  | { status: 'failed'; message: string }
)

type IssueDetailProps = {
  root: string
  number: number
  canStart: boolean
  onStart: (issue: Issue) => void
  onMakeJob: (issue: Issue) => void
  onClose: () => void
}

export const IssueDetail = ({ root, number, canStart, onStart, onMakeJob, onClose }: IssueDetailProps) => {
  const { t } = useLingui()
  const [load, setLoad] = useState<Load>({ number, status: 'loading' })

  useEffect(() => {
    let isCurrent = true
    ipc
      .issuesView(root, number)
      .then((issue) => {
        if (isCurrent) setLoad({ number, status: 'ready', issue })
      })
      .catch((error: unknown) => {
        if (isCurrent) setLoad({ number, status: 'failed', message: String(error) })
      })
    return () => {
      isCurrent = false
    }
  }, [root, number])

  const current: Load = load.number === number ? load : { number, status: 'loading' }
  const issue = current.status === 'ready' ? current.issue : null
  return (
    <section aria-label={t`Issue #${number}`} className='flex min-h-0 w-[45%] min-w-80 flex-col border-l'>
      <div className='flex shrink-0 items-center gap-2 border-b px-4 py-2'>
        <Button size='sm' disabled={!issue || !canStart} onClick={() => issue && onStart(issue)}>
          <PlayIcon />
          <Trans>Start thread from issue</Trans>
        </Button>
        <Button size='sm' variant='outline' disabled={!issue || !canStart} onClick={() => issue && onMakeJob(issue)}>
          <SquareKanbanIcon />
          <Trans>Make a job</Trans>
        </Button>
        <Button size='sm' variant='outline' disabled={!issue} onClick={() => issue && void openUrl(issue.url)}>
          <ExternalLinkIcon />
          <Trans>Open on GitHub</Trans>
        </Button>
        <IconTooltip label={t`Close issue`}>
          <Button size='icon-sm' variant='ghost' aria-label={t`Close issue`} className='ml-auto' onClick={onClose}>
            <XIcon />
          </Button>
        </IconTooltip>
      </div>
      <ScrollArea className='min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!'>
        {current.status === 'loading' ? (
          <div className='flex flex-col gap-3 p-4'>
            <Skeleton className='h-6 w-3/4' />
            <Skeleton className='h-4 w-1/3' />
            <Skeleton className='h-24 w-full' />
          </div>
        ) : current.status === 'failed' ? (
          <p className='p-4 text-sm text-destructive select-text'>{current.message}</p>
        ) : (
          <IssueBody issue={current.issue} />
        )}
      </ScrollArea>
    </section>
  )
}

const IssueBody = ({ issue }: { issue: Issue }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()
  const { author } = issue
  const opened = formatDate(issue.createdAt)
  const assignees = issue.assignees.length > 0 ? issue.assignees.join(', ') : t`none`
  return (
    <article className='flex flex-col gap-4 p-4'>
      <header className='flex flex-col gap-2'>
        <h2 className='text-base font-semibold text-foreground select-text'>
          {issue.title} <span className='font-normal text-muted-foreground'>#{issue.number}</span>
        </h2>
        <div className='flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground'>
          <span className='flex items-center gap-1 rounded-sm border border-line px-2 py-0.5 text-foreground'>
            <IssueStateIcon state={issue.state} className='size-3.5' />
            {translate(ISSUE_STATE_LABELS[issue.state])}
          </span>
          {issue.author ? (
            <span>
              <Trans>
                {author} opened {opened}
              </Trans>
            </span>
          ) : null}
        </div>
        {issue.labels.length > 0 ? (
          <div className='flex flex-wrap gap-1'>
            {issue.labels.map((label) => (
              <LabelChip key={label.name} label={label} />
            ))}
          </div>
        ) : null}
        <p className='text-xs text-muted-foreground'>
          <Trans>Assignees: {assignees}</Trans>
        </p>
      </header>
      <IssueMarkdown text={issue.body} />
      {issue.comments.length > 0 ? (
        <section aria-label={t`Comments`} className='flex flex-col gap-3 border-t pt-4'>
          <h3 className='text-xs font-medium tracking-wide text-muted-foreground uppercase'>
            <Plural value={issue.comments.length} one='# comment' other='# comments' />
          </h3>
          {issue.comments.map((comment) => (
            <div key={comment.url} className='flex flex-col gap-1.5 rounded-lg border p-3'>
              <div className='text-xs text-muted-foreground'>
                <span className='font-medium text-foreground'>{comment.author ?? 'ghost'}</span> ·{' '}
                {formatDate(comment.createdAt)}
              </div>
              <IssueMarkdown text={comment.body} />
            </div>
          ))}
        </section>
      ) : null}
    </article>
  )
}
