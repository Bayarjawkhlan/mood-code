import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { MarkdownLink } from '@/components/markdown-link'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { askerName } from '@/features/bots/caps'
import { IssueMarkdown } from '@/features/issues/components/issue-markdown'
import { IconButton, IconTooltip } from '@/features/shortcuts/components/icon-button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { CheckIcon, EllipsisIcon, GitBranchIcon, Maximize2Icon, Minimize2Icon, MinusIcon, XIcon } from 'lucide-react'
import { needsYesToCheck, outsiderOf } from '../asker'
import { focusCard } from '../board-dom'
import { COLUMN_LABELS } from '../constants'
import { useJobDialogs } from '../dialogs'
import { lookAgain } from '../gatekeeper'
import { accessLabel, eventLabel, reasonLabel, whenLabel } from '../labels'
import { builtInLabel, recipeOf } from '../recipes'
import { useJobs } from '../store'
import type { HandInCheck, Job, JobView } from '../types'
import { addJobs, emptyDraft, openJobEditor } from '../utils'
import { DetailActions } from './detail-actions'
import { DetailPart, TextButton } from './detail-part'
import { CheckPart, OverlapPart, PlanPart, ReviewPart } from './gate-parts'
import { JobProject } from './job-card'
import { JobFactsLine } from './job-facts'
import { JobMenuItems } from './job-menu'
import { leaveFocusToAsk } from './menu-parts'
import { OutputText } from './run-output'
import { StageSteps } from './stage-steps'
import { ChangesPart, CommitsPart, PreviewsPart, SubThreadsPart } from './work-parts'

type JobDetailProps = { job: Job; view: JobView; now: number }

export const JobDetail = ({ job, view, now }: JobDetailProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const openJob = useJobs((state) => state.openJob)
  const isWide = useJobDialogs((state) => state.isWide)
  const setWide = useJobDialogs((state) => state.setWide)

  const panelRef = useRef<HTMLElement>(null)
  const jobId = job.id

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true })
    void lookAgain(jobId)
  }, [jobId])

  const close = () => {
    openJob(null)
    focusCard(jobId)
  }

  const { description, quote } = job
  const hasMore = job.images.length + job.files.length + job.doneWhen.length + job.touches.length > 0
  const doesNow = view.column === 'implementing' ? (job.note?.text ?? null) : null
  const reason = view.reason ? reasonLabel(view.reason, now) : doesNow
  const isPlanWaiting = view.reason?.kind === 'planReady'
  return (
    <aside
      ref={panelRef}
      data-job-panel
      tabIndex={-1}
      aria-label={t`Job: ${job.title}`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        close()
      }}
      className={cn(
        'absolute inset-y-0 right-0 z-10 flex flex-col border-l border-line2 bg-background shadow-[-16px_0_32px_-20px_rgb(0_0_0/0.5)] outline-none',
        isWide ? 'w-full' : 'w-[min(30rem,100%)]'
      )}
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
            <DropdownMenuContent align='end' className='min-w-48' onCloseAutoFocus={leaveFocusToAsk}>
              <JobMenuItems job={job} view={view} menu='dropdown' />
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton
            label={isWide ? t`Show beside the board` : t`Show as a full page`}
            size='icon-xs'
            onClick={() => setWide(!isWide)}
          >
            {isWide ? <Minimize2Icon /> : <Maximize2Icon />}
          </IconButton>
          <IconButton label={t`Close`} size='icon-xs' onClick={close}>
            <XIcon />
          </IconButton>
        </div>
        <div className='flex flex-wrap items-baseline gap-x-2.5 gap-y-1'>
          <RecipeName job={job} />
          <StageSteps job={job} view={view} />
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
        <AskerLine job={job} isAsking={view.reason?.kind === 'checkAsks'} />
        <DetailActions job={job} view={view} />
      </header>
      <div
        className={cn(
          'min-h-0 flex-1 overflow-y-auto px-5 py-4 text-[13px] select-text',
          isWide
            ? 'columns-[26rem] gap-10 [column-rule:1px_solid_var(--line)] *:mb-6 *:break-inside-avoid-column'
            : 'flex flex-col gap-6'
        )}
      >
        {isPlanWaiting ? <PlanPart job={job} /> : null}
        <LandPart job={job} />
        <HandInPart job={job} />
        <PreviewsPart job={job} />
        <ChangesPart job={job} />
        <HookPart job={job} />
        <CheckPart job={job} />
        <ReviewPart job={job} />
        <OverlapPart job={job} />
        <DetailPart
          title={t`Description`}
          action={
            <TextButton onClick={() => openJobEditor(jobId)}>
              <Trans>Edit</Trans>
            </TextButton>
          }
        >
          {description === '' && quote === null ? (
            <p className='text-muted-foreground'>
              {hasMore ? (
                <Trans>No description.</Trans>
              ) : (
                <Trans>Only the title so far. The agent gets just that.</Trans>
              )}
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
        </DetailPart>
        <DoneWhenPart job={job} />
        {isPlanWaiting ? null : <PlanPart job={job} />}
        <TouchesPart job={job} />
        <CommitsPart job={job} />
        <SubThreadsPart job={job} />
        <WorkPart job={job} view={view} />
        <TimelinePart job={job} now={now} />
      </div>
    </aside>
  )
}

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
  const { summary, followUps, noChange } = handIn
  const { title: jobTitle } = job
  const followUpOf = { label: t`Follow-up of “${jobTitle}”`, url: null, text: '' }
  return (
    <DetailPart title={job.handIn ? t`Hand-in` : t`Handed in before the last change`}>
      <IssueMarkdown text={summary} />
      {noChange === null ? null : (
        <p className='text-fg2'>
          <Trans>No file changed. The agent says why: {noChange}</Trans>
        </p>
      )}
      {followUps.length === 0 ? null : (
        <ul aria-label={t`Follow-ups`} className='flex flex-col'>
          <li aria-hidden className='pt-1 text-[12px] text-muted-foreground'>
            <Trans>Follow-ups</Trans>
          </li>
          {followUps.map((title, index) => (
            <li key={index} className='flex items-baseline gap-2 border-b border-line py-1.5'>
              <span className='min-w-0 flex-1 wrap-anywhere text-fg2'>{title}</span>
              <TextButton
                label={t`Make a job of ${title}`}
                onClick={() =>
                  addJobs([
                    {
                      ...emptyDraft(job.projectId ?? undefined),
                      title,
                      quote: followUpOf,
                      request: job.request,
                      textBy: job.textBy
                    }
                  ])
                }
              >
                <Trans>Make a job</Trans>
              </TextButton>
            </li>
          ))}
        </ul>
      )}
    </DetailPart>
  )
}

const LandPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()

  const problem = job.landing?.problem
  const output = problem?.kind === 'hookFailed' ? problem.text : problem?.kind === 'checkFailed' ? problem.output : ''
  const files = problem?.kind === 'conflict' ? problem.files : []
  if (output.trim() === '' && files.length === 0) return null
  return (
    <DetailPart title={files.length > 0 ? t`Files that conflict` : t`Why it was not merged`}>
      {files.length > 0 ? (
        <ul className='flex flex-col gap-0.5 font-mono text-[11.5px] text-fg2'>
          {files.map((file) => (
            <li key={file} className='wrap-anywhere'>
              {file}
            </li>
          ))}
        </ul>
      ) : (
        <OutputText text={output} />
      )}
    </DetailPart>
  )
}

const HookPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()

  const left = job.change?.notCommitted
  if (left?.kind !== 'hookFailed' || left.text.trim() === '') return null
  return (
    <DetailPart title={t`Output of the hook`}>
      <OutputText text={left.text} />
    </DetailPart>
  )
}

const DoneWhenPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()

  const { doneWhen, handIn, review } = job
  if (doneWhen.length === 0) return null
  const by = review?.by ?? ''
  const isReviewed = review?.verdict === 'pass' || review?.verdict === 'changes'
  return (
    <DetailPart title={t`Done when`}>
      <ul className='flex flex-col'>
        {doneWhen.map((check) => (
          <li key={check.id} className='flex flex-col gap-1 border-b border-line py-1.5 last:border-b-0'>
            <span className='wrap-anywhere text-foreground'>{check.text}</span>
            <Answer who={t`The agent`} answer={handIn?.checks.find(({ id }) => id === check.id)} />
            {isReviewed ? <Answer who={by} answer={review.checks.find(({ id }) => id === check.id)} /> : null}
          </li>
        ))}
      </ul>
      {handIn && !isReviewed ? (
        <p className='text-[12px] text-muted-foreground'>
          <Trans>This is what the agent says. Look for yourself before you finish the job.</Trans>
        </p>
      ) : null}
    </DetailPart>
  )
}

const Answer = ({ who, answer }: { who: string; answer: HandInCheck | undefined }) => (
  <span className='flex gap-2 text-[12px]'>
    {answer === undefined ? (
      <MinusIcon aria-hidden className='mt-px size-3.5 shrink-0 text-muted-foreground' />
    ) : answer.met ? (
      <CheckIcon aria-hidden className='mt-px size-3.5 shrink-0 text-fg2' />
    ) : (
      <XIcon aria-hidden className='mt-px size-3.5 shrink-0 text-warn' />
    )}
    <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
      <span className={answer?.met === false ? 'text-warn' : 'text-fg2'}>
        {answer === undefined ? (
          <Trans>{who}: no answer yet</Trans>
        ) : answer.met ? (
          <Trans>{who}: done</Trans>
        ) : (
          <Trans>{who}: not done</Trans>
        )}
      </span>
      {answer?.proof ? (
        <span className='font-mono text-[11.5px] wrap-anywhere whitespace-pre-wrap text-muted-foreground'>
          {answer.proof}
        </span>
      ) : null}
    </span>
  </span>
)

const TouchesPart = ({ job: { touches } }: { job: Job }) => {
  const { t } = useLingui()

  if (touches.length === 0) return null
  return (
    <DetailPart title={t`Will likely change`}>
      <ul className='flex flex-col gap-0.5 font-mono text-[11.5px] text-fg2'>
        {touches.map((file) => (
          <li key={file} className='wrap-anywhere'>
            {file}
          </li>
        ))}
      </ul>
    </DetailPart>
  )
}

const AskerLine = ({ job, isAsking }: { job: Job; isAsking: boolean }) => {
  const request = outsiderOf(job)
  const { textBy } = job
  if (!request)
    return textBy === null ? null : (
      <p className='text-[12.5px] wrap-anywhere text-fg2 select-text'>
        <Trans>The text of this job is by {textBy}, so only you can merge it.</Trans>
      </p>
    )
  const name = askerName(request)
  const level = accessLabel(request.access)
  return (
    <p className='text-[12.5px] wrap-anywhere text-fg2 select-text'>
      <Trans>
        {name} asked for this job. Its agent works for them with “{level}” at most.
      </Trans>{' '}
      {needsYesToCheck(job) && !isAsking ? <Trans>The check waits for your yes.</Trans> : null}{' '}
      {request.url === null ? null : <MarkdownLink href={request.url}>{request.reference ?? request.url}</MarkdownLink>}
    </p>
  )
}

const RecipeName = ({ job }: { job: Job }) => {
  const translate = useTranslate()
  const recipe = useJobs((state) => recipeOf(job, state.recipes))

  const label = builtInLabel(recipe.id)
  return <span className='text-[12.5px] text-fg2'>{label ? translate(label) : recipe.name}</span>
}

const WorkPart = ({ job, view }: { job: Job; view: JobView }) => {
  const { t } = useLingui()

  const { work, threadId } = job
  if (threadId === null) return null
  return (
    <DetailPart title={t`Work`}>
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
      {work && job.change?.isOnBase ? <OnBaseLine base={work.base} /> : null}
    </DetailPart>
  )
}

const OnBaseLine = ({ base }: { base: string }) => (
  <p className='text-[12px] text-warn'>
    <Trans>
      Its commits are on {base} already, and Mood Code did not put them there. Its agent may have merged them.
    </Trans>
  </p>
)

const TimelinePart = ({ job, now }: { job: Job; now: number }) => {
  const { t } = useLingui()

  const { interruptions } = job
  return (
    <DetailPart title={t`Timeline`}>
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
    </DetailPart>
  )
}
