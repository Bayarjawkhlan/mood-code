import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { MarkdownLink } from '@/components/markdown-link'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IssueMarkdown } from '@/features/issues/components/issue-markdown'
import { IconButton, IconTooltip } from '@/features/shortcuts/components/icon-button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { openThreadById } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { CheckIcon, EllipsisIcon, GitBranchIcon, MessageSquareIcon, MinusIcon, XIcon } from 'lucide-react'
import { mainAction } from '../actions'
import { focusCard } from '../board-dom'
import { COLUMN_LABELS } from '../constants'
import { eventLabel, reasonLabel, whenLabel } from '../labels'
import { useJobs } from '../store'
import type { Job, JobView } from '../types'
import { addJobs, changeWhen, emptyDraft, moveJob, openJobEditor } from '../utils'
import { JobProject } from './job-card'
import { JobFactsLine } from './job-facts'
import { JobMenuItems } from './job-menu'

type JobDetailProps = { job: Job; view: JobView; now: number }

export const JobDetail = ({ job, view, now }: JobDetailProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const openJob = useJobs((state) => state.openJob)
  const hasThread = useWorkspace((state) => state.threads.some((thread) => thread.id === job.threadId))

  const panelRef = useRef<HTMLElement>(null)
  const jobId = job.id

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true })
  }, [jobId])

  const close = () => {
    openJob(null)
    focusCard(jobId)
  }

  const { description, quote, threadId } = job
  const main = mainAction(job, view)
  const reason = view.reason ? reasonLabel(view.reason, now) : null
  const canStart = main === null && !view.isOpen && (view.column === 'pending' || view.column === 'waiting')
  const isQueued = job.phase.kind === 'queued' && !view.isOpen
  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      aria-label={t`Job: ${job.title}`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        close()
      }}
      className='absolute inset-y-0 right-0 z-10 flex w-[min(30rem,100%)] flex-col border-l border-line2 bg-background shadow-[-16px_0_32px_-20px_rgb(0_0_0/0.5)] outline-none'
    >
      <header className='flex shrink-0 flex-col gap-2.5 border-b border-line px-5 pt-3.5 pb-3'>
        <div className='flex items-start gap-2'>
          <JobProject job={job} />
          <h2 className='min-w-0 flex-1 text-[15px] leading-5 font-semibold wrap-anywhere text-foreground select-text'>
            {job.title}
          </h2>
          <DropdownMenu>
            <IconTooltip label={t`More`}>
              <DropdownMenuTrigger asChild>
                <Button variant='ghost' size='icon-xs' aria-label={t`More`} className='text-muted-foreground'>
                  <EllipsisIcon />
                </Button>
              </DropdownMenuTrigger>
            </IconTooltip>
            <DropdownMenuContent align='end' className='min-w-48'>
              <JobMenuItems job={job} view={view} menu='dropdown' />
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton label={t`Close`} size='icon-xs' onClick={close}>
            <XIcon />
          </IconButton>
        </div>
        <p className='text-[12.5px] text-fg2 select-text'>
          <span className='text-foreground'>{translate(COLUMN_LABELS[view.column])}</span>
          {reason === null ? null : (
            <span className={cn(view.group === 'needsYou' && 'text-warn')}>
              {' · '}
              {reason}
            </span>
          )}
        </p>
        <div className='flex flex-wrap items-center gap-1.5'>
          {main ? (
            <Button size='sm' onClick={main.run}>
              {main.label}
            </Button>
          ) : null}
          {canStart ? (
            <Button size='sm' onClick={() => moveJob(jobId, 'implementing')}>
              <Trans>Start now</Trans>
            </Button>
          ) : null}
          {view.column === 'implementing' ? (
            <>
              <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'waiting')}>
                <Trans>Pause</Trans>
              </Button>
              <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'done')}>
                <Trans>Hand in…</Trans>
              </Button>
            </>
          ) : null}
          {view.group === 'toReview' && hasThread ? (
            <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'implementing')}>
              <Trans>Ask for changes…</Trans>
            </Button>
          ) : null}
          {view.column === 'pending' ? (
            <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'waiting')}>
              <Trans>Queue it…</Trans>
            </Button>
          ) : null}
          {isQueued ? (
            <Button size='sm' variant='outline' onClick={() => changeWhen(jobId)}>
              <Trans>When…</Trans>
            </Button>
          ) : null}
          {hasThread && threadId !== null ? (
            <Button size='sm' variant='outline' onClick={() => openThreadById(threadId)}>
              <MessageSquareIcon />
              <Trans>Open its thread</Trans>
            </Button>
          ) : null}
        </div>
      </header>
      <div className='flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-4 text-[13px] select-text'>
        <HandInPart job={job} />
        <Part
          title={t`Description`}
          action={
            <button
              type='button'
              onClick={() => openJobEditor(jobId)}
              className='rounded-[2px] text-[12px] text-muted-foreground underline focus-ring hover:text-foreground'
            >
              <Trans>Edit</Trans>
            </button>
          }
        >
          {description === '' && quote === null ? (
            <p className='text-muted-foreground'>
              <Trans>Only the title so far. The agent gets just that.</Trans>
            </p>
          ) : null}
          {description === '' ? null : <IssueMarkdown text={description} />}
          {quote ? (
            <div className='flex flex-col gap-1.5 border-l border-line2 pl-3'>
              <p className='text-[12px] text-muted-foreground'>
                {quote.url === null ? quote.label : <MarkdownLink href={quote.url}>{quote.label}</MarkdownLink>}
              </p>
              <IssueMarkdown text={quote.text} />
            </div>
          ) : null}
          <AttachmentsLine job={job} />
        </Part>
        <DoneWhenPart job={job} />
        <WorkPart job={job} view={view} />
        <TimelinePart job={job} now={now} />
      </div>
    </aside>
  )
}

const Part = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => (
  <section aria-label={title} className='flex flex-col gap-2'>
    <div className='flex items-center gap-2.5'>
      <h3 className='label'>{title}</h3>
      <span aria-hidden className='h-px flex-1 bg-line' />
      {action}
    </div>
    {children}
  </section>
)

const AttachmentsLine = ({ job: { images, files } }: { job: Job }) => {
  if (images.length + files.length === 0) return null
  return (
    <div className='flex flex-wrap items-center gap-1.5'>
      {images.map((image, index) => (
        <img
          key={index}
          src={`data:${image.mediaType};base64,${image.dataBase64}`}
          alt={image.name}
          className='max-h-28 max-w-44 rounded-[3px] border border-line object-contain'
        />
      ))}
      {files.map((file) => (
        <span
          key={file.path}
          title={file.path}
          className='rounded-[3px] border border-line px-1.5 py-0.5 font-mono text-[11px] text-fg2'
        >
          {file.name}
        </span>
      ))}
    </div>
  )
}

const HandInPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()

  const handIn = job.handIn ?? job.lastHandIn
  if (!handIn) return null
  const { summary, followUps } = handIn
  const { title: jobTitle } = job
  const followUpOf = { label: t`Follow-up of “${jobTitle}”`, url: null, text: '' }
  return (
    <Part title={job.handIn ? t`Hand-in` : t`Handed in before the last change`}>
      <IssueMarkdown text={summary} />
      {followUps.length === 0 ? null : (
        <ul aria-label={t`Follow-ups`} className='flex flex-col'>
          <li aria-hidden className='pt-1 text-[12px] text-muted-foreground'>
            <Trans>Follow-ups</Trans>
          </li>
          {followUps.map((title, index) => (
            <li key={index} className='flex items-baseline gap-2 border-b border-line py-1.5'>
              <span className='min-w-0 flex-1 wrap-anywhere text-fg2'>{title}</span>
              <button
                type='button'
                aria-label={t`Make a job of ${title}`}
                onClick={() => addJobs([{ ...emptyDraft(job.projectId ?? undefined), title, quote: followUpOf }])}
                className='shrink-0 rounded-[2px] text-[12px] text-muted-foreground underline focus-ring hover:text-foreground'
              >
                <Trans>Make a job</Trans>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Part>
  )
}

const DoneWhenPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()

  const { doneWhen, handIn } = job
  if (doneWhen.length === 0) return null
  return (
    <Part title={t`Done when`}>
      <ul className='flex flex-col'>
        {doneWhen.map((check) => {
          const answer = handIn?.checks.find((candidate) => candidate.id === check.id)
          return (
            <li key={check.id} className='flex gap-2 border-b border-line py-1.5 last:border-b-0'>
              {answer ? (
                answer.met ? (
                  <CheckIcon role='img' aria-label={t`The agent says yes`} className='mt-0.5 size-3.5 text-fg2' />
                ) : (
                  <XIcon role='img' aria-label={t`The agent says no`} className='mt-0.5 size-3.5 text-warn' />
                )
              ) : (
                <MinusIcon role='img' aria-label={t`No answer yet`} className='mt-0.5 size-3.5 text-muted-foreground' />
              )}
              <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
                <span className='wrap-anywhere text-foreground'>{check.text}</span>
                {answer?.proof ? (
                  <span className='font-mono text-[11.5px] wrap-anywhere whitespace-pre-wrap text-muted-foreground'>
                    {answer.proof}
                  </span>
                ) : null}
              </span>
            </li>
          )
        })}
      </ul>
      {handIn ? (
        <p className='text-[12px] text-muted-foreground'>
          <Trans>This is what the agent says. Look for yourself before you finish the job.</Trans>
        </p>
      ) : null}
    </Part>
  )
}

const WorkPart = ({ job, view }: { job: Job; view: JobView }) => {
  const { t } = useLingui()

  const { work, threadId } = job
  if (threadId === null) return null
  return (
    <Part title={t`Work`}>
      <JobFactsLine job={job} view={view} />
      {work ? (
        <button
          type='button'
          title={t`Copy the branch name`}
          onClick={() => void copyToClipboard(work.branch, t`Branch name`)}
          className='flex w-fit max-w-full items-center gap-1.5 rounded-[2px] font-mono text-[11.5px] text-fg2 focus-ring hover:text-foreground'
        >
          <GitBranchIcon aria-hidden className='size-3 shrink-0' />
          <span className='truncate'>{work.branch}</span>
        </button>
      ) : (
        <p className='text-[12px] text-muted-foreground'>
          <Trans>It works in the project folder itself, without a worktree of its own.</Trans>
        </p>
      )}
    </Part>
  )
}

const TimelinePart = ({ job, now }: { job: Job; now: number }) => {
  const { t } = useLingui()

  const { interruptions } = job
  return (
    <Part title={t`Timeline`}>
      <ol className='flex flex-col gap-1'>
        {job.timeline.map((event, index) => (
          <li key={index} className='flex items-baseline gap-3 text-[12px]'>
            <span className='min-w-0 flex-1 wrap-anywhere text-fg2'>{eventLabel(event)}</span>
            <time className='shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums'>
              {whenLabel(event.at, now)}
            </time>
          </li>
        ))}
      </ol>
      {interruptions > 1 ? (
        <p className='text-[12px] text-muted-foreground'>
          <Plural value={interruptions} one='Cut off once by a quit' other='Cut off # times by a quit' />
        </p>
      ) : null}
    </Part>
  )
}
