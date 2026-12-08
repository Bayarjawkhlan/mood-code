import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { IssueMarkdown } from '@/features/issues/components/issue-markdown'
import { formatDate } from '@/features/issues/utils'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { PrAction, PrDetail, TimelineEntry } from '@/lib/ipc'
import {
  CircleXIcon,
  FileDiffIcon,
  GitCommitHorizontalIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestIcon,
  MessageSquareIcon,
  ThumbsUpIcon
} from 'lucide-react'
import { REVIEW_STATE_LABELS } from '../constants'

type PrTimelineTabProps = {
  pr: PrDetail
  busy: PrAction['type'] | null
  onAction: (action: PrAction) => Promise<boolean>
}

export const PrTimelineTab = ({ pr, busy, onAction }: PrTimelineTabProps) => {
  const { t } = useLingui()
  useDateFormat()

  const [body, setBody] = useState('')

  const handleSend = (action: PrAction) =>
    void onAction(action).then((isDone) => {
      if (isDone) setBody('')
    })

  const isOwn = pr.author !== null && pr.author === pr.viewer
  const isOpen = pr.state === 'open' || pr.state === 'draft'
  const hasText = body.trim() !== ''
  return (
    <div className='flex h-full min-h-0 flex-col'>
      <ScrollArea className='min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!'>
        <ol aria-label={t`Timeline`} className='flex flex-col gap-3 p-4'>
          {pr.timeline.map((entry, index) => (
            <li key={`${entry.type}-${entry.at}-${index}`}>
              <TimelineRow entry={entry} />
            </li>
          ))}
        </ol>
      </ScrollArea>
      <div className='flex shrink-0 flex-col gap-2 border-t p-3'>
        <Textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder={t`Leave a comment`}
          aria-label={t`Comment`}
          className='max-h-48 min-h-16 text-sm'
        />
        <div className='flex justify-end gap-2'>
          {isOpen && !isOwn ? (
            <>
              <Button
                size='sm'
                variant='outline'
                disabled={busy !== null || !hasText}
                onClick={() => handleSend({ type: 'requestChanges', body })}
              >
                {busy === 'requestChanges' ? <Spinner /> : <FileDiffIcon />}
                <Trans>Request changes</Trans>
              </Button>
              <Button
                size='sm'
                variant='outline'
                disabled={busy !== null}
                onClick={() => handleSend({ type: 'approve', body })}
              >
                {busy === 'approve' ? <Spinner /> : <ThumbsUpIcon />}
                <Trans>Approve</Trans>
              </Button>
            </>
          ) : null}
          <Button size='sm' disabled={busy !== null || !hasText} onClick={() => handleSend({ type: 'comment', body })}>
            {busy === 'comment' ? <Spinner /> : <MessageSquareIcon />}
            <Trans>Comment</Trans>
          </Button>
        </div>
      </div>
    </div>
  )
}

const TimelineRow = ({ entry }: { entry: TimelineEntry }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const at = formatDate(entry.at)
  switch (entry.type) {
    case 'opened': {
      const author = entry.author ?? 'ghost'
      return (
        <EventLine icon={<GitPullRequestIcon className='text-git-added' />}>
          <Trans>
            {author} opened this pull request · {at}
          </Trans>
        </EventLine>
      )
    }
    case 'commit': {
      const short = entry.oid.slice(0, 7)
      return (
        <EventLine icon={<GitCommitHorizontalIcon />}>
          <span className='min-w-0 flex-1 truncate text-foreground'>{entry.headline}</span>
          <span className='shrink-0 font-mono'>{short}</span>
          <span className='shrink-0'>{at}</span>
        </EventLine>
      )
    }
    case 'merged': {
      const author = entry.author ?? 'ghost'
      return (
        <EventLine icon={<GitMergeIcon className='text-violet-400' />}>
          <Trans>
            {author} merged this pull request · {at}
          </Trans>
        </EventLine>
      )
    }
    case 'closed':
      return (
        <EventLine icon={<GitPullRequestClosedIcon className='text-git-deleted' />}>
          <Trans>Closed · {at}</Trans>
        </EventLine>
      )
    case 'comment':
      return (
        <article className='flex flex-col gap-1.5 rounded-lg border p-3'>
          <div className='text-xs text-muted-foreground'>
            <span className='font-medium text-foreground'>{entry.author ?? 'ghost'}</span> · {at}
          </div>
          <IssueMarkdown text={entry.body} />
        </article>
      )
    case 'review': {
      const state = translate(REVIEW_STATE_LABELS[entry.state])
      return (
        <article className='flex flex-col gap-1.5 rounded-lg border p-3'>
          <div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
            {entry.state === 'approved' ? (
              <ThumbsUpIcon aria-hidden className='size-3.5 text-git-added' />
            ) : entry.state === 'changesRequested' ? (
              <CircleXIcon aria-hidden className='size-3.5 text-git-deleted' />
            ) : (
              <MessageSquareIcon aria-hidden className='size-3.5' />
            )}
            <span className='font-medium text-foreground'>{entry.author ?? 'ghost'}</span>
            <span>{t`${state} · ${at}`}</span>
          </div>
          {entry.body.trim() ? <IssueMarkdown text={entry.body} /> : null}
        </article>
      )
    }
  }
}

const EventLine = ({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) => (
  <div className='flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground [&>svg]:size-4 [&>svg]:shrink-0'>
    {icon}
    {children}
  </div>
)
