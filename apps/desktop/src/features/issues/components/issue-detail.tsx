import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { IssueDetail as Issue } from '@/lib/ipc'
import { ExternalLinkIcon, PlayIcon, SquareKanbanIcon } from 'lucide-react'
import { ISSUE_STATE_LABELS } from '../constants'
import { formatDate } from '../utils'
import { DetailFrame } from './detail-frame'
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
  onBoard: ReadonlySet<string>
  onStart: (issue: Issue) => void
  onMakeJob: (issue: Issue) => void
  onClose: () => void
}

export const IssueDetail = ({ root, number, canStart, onBoard, onStart, onMakeJob, onClose }: IssueDetailProps) => {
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
  const isOnBoard = issue !== null && onBoard.has(issue.url)
  return (
    <DetailFrame
      label={t`Issue #${number}`}
      problem={current.status === 'failed' ? current.message : null}
      isLoading={current.status === 'loading'}
      onClose={onClose}
      actions={
        <>
          <Button size='sm' disabled={!issue || !canStart} onClick={() => issue && onStart(issue)}>
            <PlayIcon />
            <Trans>Start thread from issue</Trans>
          </Button>
          <Button
            size='sm'
            variant='outline'
            disabled={!issue || !canStart || isOnBoard}
            onClick={() => issue && onMakeJob(issue)}
          >
            <SquareKanbanIcon />
            {isOnBoard ? <Trans>On the board</Trans> : <Trans>Make a job</Trans>}
          </Button>
          <Button size='sm' variant='outline' disabled={!issue} onClick={() => issue && void openUrl(issue.url)}>
            <ExternalLinkIcon />
            <Trans>Open on GitHub</Trans>
          </Button>
        </>
      }
    >
      {issue ? <IssueBody issue={issue} /> : null}
    </DetailFrame>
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
