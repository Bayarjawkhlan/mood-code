import { Trans, useLingui } from '@lingui/react/macro'
import { memo } from 'react'
import type { ReactNode } from 'react'
import { StatusRing } from '@/components/status-ring'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useSettings } from '@/features/settings/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { EllipsisIcon } from 'lucide-react'
import { mainAction } from '../actions'
import { outsiderName } from '../asker'
import { COLUMN_LABELS } from '../constants'
import { cardLabel, cardReasonLabel, notAloneLabel, overlapText, reasonLabel } from '../labels'
import { whyNotAlone } from '../land'
import { recipeOf } from '../recipes'
import { resultLines } from '../results'
import { accessOf, readsOnly } from '../runner'
import { mayStopToAsk } from '../several'
import { useJobs } from '../store'
import type { Job, JobView } from '../types'
import { usePick } from '../use-pick'
import { JobFactsLine } from './job-facts'
import { JobMenuItems } from './job-menu'
import { JobKindMark } from './kind-flip'
import { leaveFocusToAsk } from './menu-parts'
import { StageSteps } from './stage-steps'

type JobCardProps = {
  job: Job
  view: JobView
  now: number
  isTabStop: boolean
  isCarried: boolean
  isOpen: boolean
}

export const JobCard = memo(({ job, view, now, isTabStop, isCarried, isOpen }: JobCardProps) => {
  const translate = useTranslate()
  const { isPicked, handleOpen } = usePick(job, view)

  const isFinished = view.group === 'finished'
  return (
    <JobContextMenu job={job} view={view}>
      <li
        data-job-card={job.id}
        className={cn(
          'group/card relative flex cursor-default flex-col gap-1.5 rounded-[3px] border border-line bg-background px-2.5 py-2 [contain-intrinsic-size:auto_76px] [content-visibility:auto] hover:border-line2 has-data-[state=open]:border-line2 [&_img]:pointer-events-none',
          view.group === 'needsYou' && 'border-l-warn',
          isOpen && 'border-line2 bg-raise',
          isPicked && 'border-foreground bg-raise hover:border-foreground',
          isCarried && 'opacity-40'
        )}
      >
        <button
          type='button'
          data-job-button
          tabIndex={isTabStop ? 0 : -1}
          aria-label={cardLabel(job, view, translate(COLUMN_LABELS[view.column]), now)}
          aria-pressed={isPicked || undefined}
          onClick={handleOpen}
          className='absolute inset-0 rounded-[3px] focus-ring'
        />
        <div className='pointer-events-none flex items-start gap-1.5'>
          <JobProject job={job} />
          <span
            className={cn(
              'line-clamp-3 min-w-0 flex-1 text-[13px] leading-[18px] wrap-anywhere',
              isFinished ? 'text-fg2' : 'text-foreground'
            )}
          >
            {job.title}
          </span>
        </div>
        <JobMenuButton job={job} view={view} isTabStop={isTabStop} className='absolute top-1.5 right-1.5 bg-raise' />
        <JobState job={job} view={view} now={now} />
        <JobNotes job={job} view={view} />
        <div className='pointer-events-none flex flex-wrap items-center gap-x-2 gap-y-0.5'>
          <JobKindMark isInCard job={job} className='font-mono text-[11px] text-muted-foreground' />
          <JobFactsLine job={job} view={view} />
        </div>
      </li>
    </JobContextMenu>
  )
})
JobCard.displayName = 'JobCard'

export const JobProject = ({ job }: { job: Job }) => {
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === job.projectId) ?? null)

  return (
    <span title={project?.name} className='flex h-[18px] shrink-0 items-center'>
      <ProjectAvatar project={project} size='sm' />
    </span>
  )
}

type JobItemProps = { job: Job; view: JobView }

export const JobContextMenu = ({ job, view, children }: JobItemProps & { children: ReactNode }) => (
  <ContextMenu>
    <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
    <ContextMenuContent className='min-w-48' onCloseAutoFocus={leaveFocusToAsk}>
      <JobMenuItems job={job} view={view} menu='context' />
    </ContextMenuContent>
  </ContextMenu>
)

type JobMenuButtonProps = JobItemProps & { isTabStop: boolean; className?: string }

export const JobMenuButton = ({ job, view, isTabStop, className }: JobMenuButtonProps) => {
  const { t } = useLingui()

  const { title } = job
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type='button'
          data-no-carry
          tabIndex={isTabStop ? 0 : -1}
          aria-label={t`Actions for ${title}`}
          className={cn(
            'icon-action shrink-0 opacity-0 focus-ring group-hover/card:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100',
            className ?? 'relative'
          )}
        >
          <EllipsisIcon />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='min-w-48' onCloseAutoFocus={leaveFocusToAsk}>
        <JobMenuItems job={job} view={view} menu='dropdown' />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// The line in plain words that says why the job stands where it does, and the one thing that moves it on.
type JobStateProps = JobItemProps & { now: number; isInRow?: boolean }

export const JobState = ({ job, view, now, isInRow }: JobStateProps) => {
  // Said by the group's header already.
  const isPlain = view.reason?.kind === 'finished' && view.reason.how === 'accepted'
  const reason = view.reason && !isPlain ? cardReasonLabel(view.reason, now) : null
  const action = view.reason?.kind === 'heldBack' ? null : mainAction(job, view)
  const mayAsk = useSettings(() => view.reason?.kind === 'planned' && !readsOnly(job) && mayStopToAsk(accessOf(job)))
  if (view.column === 'implementing') {
    const text = reason ?? job.note?.text ?? null
    return (
      <div className='pointer-events-none flex min-w-0 items-start gap-1.5 text-[12px] leading-4 text-fg2'>
        <StatusRing state='working' className='mt-0.5 size-3' />
        <div className={cn('flex min-w-0 flex-1 gap-1', isInRow ? 'gap-2.5' : 'flex-col')}>
          {view.stage ? (
            <StageSteps
              job={job}
              view={view}
              className={
                isInRow
                  ? 'shrink-0 flex-nowrap [&>li:not([aria-current])]:hidden @4xl:[&>li:not([aria-current])]:block'
                  : undefined
              }
            />
          ) : null}
          {text === null ? null : (
            <span
              title={text}
              className={isInRow ? 'hidden max-w-64 truncate @4xl:block' : 'line-clamp-2 wrap-anywhere'}
            >
              {text}
            </span>
          )}
        </div>
      </div>
    )
  }
  if (reason === null && action === null) return null
  const isProblem = view.group === 'needsYou' || view.reason?.kind === 'startFailed'
  return (
    <div className='pointer-events-none flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-[12px] leading-4'>
      {view.stage && !isInRow ? <StageSteps job={job} view={view} className='w-full' /> : null}
      {reason === null ? null : (
        <span
          title={view.reason ? reasonLabel(view.reason, now) : undefined}
          className={cn('line-clamp-3 min-w-0 wrap-anywhere', isProblem ? 'text-warn' : 'text-muted-foreground')}
        >
          {reason}
        </span>
      )}
      {mayAsk ? (
        <span className='min-w-0 text-warn'>
          <Trans>Its agent may stop to ask</Trans>
        </span>
      ) : null}
      {action ? (
        <button
          type='button'
          data-no-carry
          tabIndex={-1}
          onClick={action.run}
          className='pointer-events-auto relative shrink-0 rounded-[2px] text-foreground underline decoration-line2 underline-offset-3 focus-ring hover:decoration-foreground'
        >
          {action.label}
        </button>
      ) : null}
    </div>
  )
}

// Which rule left a finished job for the user, where jobs are merged by themselves.
const useNotAlone = (job: Job, view: JobView) => {
  const mode = useJobs((state) => (job.projectId === null ? 'ask' : (state.landModes[job.projectId] ?? 'ask')))
  const command = useJobs((state) => (job.projectId === null ? null : (state.checks[job.projectId]?.command ?? null)))
  const recipe = useJobs((state) => recipeOf(job, state.recipes))

  if (mode === 'ask' || view.reason?.kind !== 'handedIn' || job.work === null) return null
  const why = whyNotAlone(job, { mode, command, recipe })
  // The line about the results says these two already.
  return why?.kind === 'notChecked' || why?.kind === 'notReviewed' ? null : why
}

// What a card says besides where the job stands: who made it, what was checked, and what may clash.
export const JobNotes = ({ job, view, isInRow }: JobItemProps & { isInRow?: boolean }) => {
  const { t } = useLingui()
  const overlaps = useJobs((state) => state.overlaps.get(job.id))
  const recipe = useJobs((state) => recipeOf(job, state.recipes))

  const { source, change, phase } = job
  const base = change?.isOnBase && view.group !== 'finished' ? (job.work?.base ?? null) : null
  const isHandedIn = view.group === 'toReview' && phase.kind === 'handedIn'
  const asker = view.group === 'finished' || view.reason?.kind === 'checkAsks' ? null : outsiderName(job)
  const maker = source?.kind === 'agent' && view.column === 'pending' && !isInRow ? source.title : null
  const hasChangedCheck = view.group !== 'finished' && (change?.inputs.length ?? 0) > 0
  const overlap = isInRow ? undefined : overlaps?.[0]
  const why = useNotAlone(job, view)
  const alone = why && notAloneLabel(why)
  const writer = view.group === 'finished' || asker !== null || why?.kind === 'textBy' ? null : job.textBy
  if (
    !isHandedIn &&
    asker === null &&
    writer === null &&
    maker === null &&
    !hasChangedCheck &&
    !overlap &&
    base === null &&
    alone === null
  )
    return null
  return (
    <div
      className={cn(
        'pointer-events-none min-w-0 text-[12px] leading-4 text-muted-foreground',
        isInRow ? 'truncate [&_span+span]:ml-2.5' : 'flex flex-col gap-0.5'
      )}
    >
      {isHandedIn ? (
        <span className={isInRow ? 'contents' : 'flex flex-wrap gap-x-2.5'}>
          {resultLines(job, recipe).map(({ id, text, isProblem }) => (
            <span key={id} className={cn(isProblem ? 'text-warn' : isInRow && 'hidden @4xl:inline')}>
              {text}
            </span>
          ))}
        </span>
      ) : null}
      {hasChangedCheck ? (
        <span className='text-warn'>
          <Trans>Changed what the check depends on</Trans>
        </span>
      ) : null}
      {alone === null ? null : (
        <span
          title={alone}
          className={cn('text-fg2', !isInRow && 'line-clamp-2 wrap-anywhere')}
        >{t`Not merged by itself: ${alone}`}</span>
      )}
      {base === null ? null : <span className='text-warn'>{t`Its commits are on ${base} already`}</span>}
      {overlap && overlaps ? (
        <span title={overlaps.map(overlapText).join('\n')} className='line-clamp-2 wrap-anywhere text-fg2'>
          {overlapText(overlap)}
        </span>
      ) : null}
      {asker === null ? null : (
        <span className={cn('text-fg2', !isInRow && 'wrap-anywhere')}>{t`Asked for by ${asker}`}</span>
      )}
      {writer === null ? null : (
        <span className={cn('text-fg2', !isInRow && 'wrap-anywhere')}>{t`Text by ${writer}`}</span>
      )}
      {maker === null ? null : (
        <span className='line-clamp-2 wrap-anywhere'>{t`Added by the agent of “${maker}”`}</span>
      )}
    </div>
  )
}
