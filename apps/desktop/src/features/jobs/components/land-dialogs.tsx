import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectId } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { focusOpener, lastPlace } from '../board-dom'
import { useJobDialogs } from '../dialogs'
import type { LandAsk } from '../dialogs'
import {
  askToLand,
  askToLandNight,
  isNightAsIs,
  jobsOnNight,
  landAll,
  landTargetOf,
  landsAsIs,
  letAgentMerge,
  lookAtMerge,
  lookAtNight,
  lookBeforeAll,
  mergeAllPlan,
  whyUnproven
} from '../landing'
import { errorText } from '../now'
import { mergeAllQuestion, mergeNightQuestion, mergeQuestion, uncommittedText } from '../questions'
import type { QuestionLine } from '../questions'
import { useJobs } from '../store'
import type { Job, Night } from '../types'
import { LandRulesForm } from './land-rules-form'

export const LandDialogs = () => {
  const ask = useJobDialogs((state) => state.landAsk)
  const setLandAsk = useJobDialogs((state) => state.setLandAsk)

  // Radix plays the closing animation with the last content.
  const [shown, setShown] = useState<LandAsk | null>(null)
  if (ask && ask !== shown) setShown(ask)
  const close = () => setLandAsk(null)

  return (
    <Dialog open={ask !== null} onOpenChange={(open) => (open ? null : close())}>
      <DialogContent
        className='flex max-h-[86vh] flex-col gap-0 p-0 sm:max-w-lg'
        onCloseAutoFocus={(event) => {
          if (shown?.kind !== 'job') return
          event.preventDefault()
          focusOpener(lastPlace(), shown.jobId)
        }}
      >
        {shown ? <LandQuestion ask={shown} onClose={close} /> : null}
      </DialogContent>
    </Dialog>
  )
}

const LandQuestion = ({ ask, onClose }: { ask: LandAsk; onClose: () => void }) => {
  switch (ask.kind) {
    case 'job':
      return <MergeJob key={ask.jobId} jobId={ask.jobId} onClose={onClose} />
    case 'all':
      return <MergeAll key={ask.projectId} projectId={ask.projectId} onClose={onClose} />
    case 'night':
      return <MergeNight key={ask.night.branch} night={ask.night} onClose={onClose} />
    case 'rules':
      return <LandRulesForm key={ask.projectId} projectId={ask.projectId} onClose={onClose} />
  }
}

type LandFrameProps = { title: ReactNode; description?: ReactNode; children: ReactNode; actions: ReactNode }

const LandFrame = ({ title, description, children, actions }: LandFrameProps) => (
  <>
    <DialogHeader className='shrink-0 border-b border-line px-5 py-3.5 pr-12'>
      <DialogTitle className='wrap-anywhere'>{title}</DialogTitle>
      <DialogDescription className='text-[12.5px]'>{description}</DialogDescription>
    </DialogHeader>
    <div className='flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4 text-[13px] text-fg2'>{children}</div>
    <DialogFooter className='mx-0 mb-0 shrink-0 flex-wrap border-t border-line px-5 py-3'>{actions}</DialogFooter>
  </>
)

const useLook = <View,>(read: () => Promise<View>, key: string) => {
  const [loaded, setLoaded] = useState<{ key: string; view: View | { error: string } | null }>({ key: '', view: null })

  useEffect(() => {
    let isCurrent = true
    read()
      .catch((error: unknown) => ({ error: errorText(error) }))
      .then((view) => {
        if (isCurrent) setLoaded({ key, view })
      })
      .catch(() => undefined)
    return () => {
      isCurrent = false
    }
    // Read once, when the question opens; the merge itself looks again before each step.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [key])

  return loaded.key === key ? loaded.view : null
}

const Looking = () => (
  <p role='status' className='text-muted-foreground'>
    <Trans>Asking Git where things stand…</Trans>
  </p>
)

const Lines = ({ lines }: { lines: ReadonlyArray<QuestionLine> }) =>
  lines.map(({ text, isWarning }) => (
    <p key={text} className={cn('wrap-anywhere', isWarning && 'text-warn')}>
      {text}
    </p>
  ))

const Unproven = ({ job }: { job: Job }) => {
  const why = whyUnproven(job)

  return why === null ? null : <span className='text-warn'> · {why}</span>
}

const MergeJob = ({ jobId, onClose }: { jobId: string; onClose: () => void }) => {
  const job = useJobs((state) => state.jobs.find((candidate) => candidate.id === jobId))
  const target = job ? (landTargetOf(job) ?? '') : ''
  const view = useLook(() => lookAtMerge(jobId, target), jobId)

  if (!job) return null
  const { change } = job
  const isAsIs = landsAsIs(job)
  const seen = view && 'look' in view ? view : null
  const { title, lines } = mergeQuestion(job, target, seen)
  const look = seen?.look ?? null
  const isConflict = seen?.problem?.kind === 'conflict'
  const uncommitted = look && uncommittedText(look)
  const added = change?.added ?? 0
  const removed = change?.removed ?? 0

  const handleMerge = () => {
    onClose()
    if (seen) askToLand(jobId, { isAsIs, shown: seen.shown })
  }

  const handleAgent = () => {
    onClose()
    void letAgentMerge(jobId, target)
  }

  return (
    <LandFrame
      title={title}
      description={job.title}
      actions={
        <>
          <Button variant='outline' onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          {isConflict ? (
            <Button onClick={handleAgent}>
              <Trans>Let the agent fix it</Trans>
            </Button>
          ) : (
            <Button autoFocus disabled={seen === null || seen.problem !== null} onClick={handleMerge}>
              {isAsIs ? <Trans>Merge as it is</Trans> : <Trans>Merge</Trans>}
            </Button>
          )}
        </>
      }
    >
      {view === null ? <Looking /> : null}
      {view && 'error' in view ? <p className='text-warn'>{view.error}</p> : null}
      {look ? (
        <p>
          <Plural value={look.ahead - (look.others?.count ?? 0)} one='# commit' other='# commits' />
          {change ? (
            <>
              {', '}
              <Plural value={change.fileCount} one='# file' other='# files' />{' '}
              <span className='font-mono text-[12px] tabular-nums'>
                <span className='text-diff-added'>+{added}</span> <span className='text-diff-deleted'>−{removed}</span>
              </span>
            </>
          ) : null}
          {uncommitted ? `. ${uncommitted}` : null}
        </p>
      ) : null}
      <Lines lines={lines} />
    </LandFrame>
  )
}

const MergeAll = ({ projectId, onClose }: { projectId: ProjectId; onClose: () => void }) => {
  const { t } = useLingui()
  const views = useJobs((state) => state.views)
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === projectId))

  const plan = mergeAllPlan(projectId, views)
  const { left, targets } = plan
  const view = useLook(() => lookBeforeAll(plan.going.map((job) => job.id)), projectId)
  const seen = view && 'shown' in view ? view : null
  const firsts = seen?.firsts ?? null
  // One that became ready since is left for the next time, because nobody looked at it.
  const going = seen ? plan.going.filter((job) => seen.shown.has(job.id)) : plan.going
  const count = going.length
  const { title, lines } = mergeAllQuestion({ targets, count, firsts })

  const handleMerge = () => {
    onClose()
    if (seen)
      landAll(
        going.map((job) => job.id),
        seen.shown
      )
  }

  return (
    <LandFrame
      title={title}
      description={project?.name}
      actions={
        <>
          <Button variant='outline' onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button autoFocus disabled={count === 0 || firsts === null} onClick={handleMerge}>
            <Plural value={count} one='Merge # job' other='Merge # jobs' />
          </Button>
        </>
      }
    >
      <ol aria-label={t`Jobs to merge`} className='flex list-decimal flex-col gap-1 pl-5'>
        {going.map((job) => (
          <li key={job.id} className='wrap-anywhere text-foreground'>
            {job.title}
            <Unproven job={job} />
          </li>
        ))}
      </ol>
      {left.length === 0 ? null : (
        <div className='flex flex-col gap-1'>
          <p className='text-warn'>
            <Trans>Left out, merge them one at a time:</Trans>
          </p>
          <ul className='flex flex-col gap-1'>
            {left.map(({ job, why }) => (
              <li key={job.id} className='wrap-anywhere'>
                {job.title} <span className='text-muted-foreground'>· {why}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {view === null ? <Looking /> : null}
      {view && 'error' in view ? <p className='text-warn'>{view.error}</p> : null}
      <Lines lines={lines} />
    </LandFrame>
  )
}

const MergeNight = ({ night, onClose }: { night: Night; onClose: () => void }) => {
  const { t } = useLingui()
  const jobs = useJobs((state) => state.jobs)
  const command = useJobs((state) => state.checks[night.projectId]?.command ?? null)
  const view = useLook(() => lookAtNight(night), night.branch)

  const { branch, base } = night
  const landed = jobsOnNight(night, jobs)
  const isAsIs = isNightAsIs(night)
  const seen = view && 'look' in view ? view : null
  const { title, lines } = mergeNightQuestion({ base, view: seen, isAsIs, hasCheck: command !== null })

  const handleMerge = () => {
    onClose()
    if (seen) askToLandNight(night, { isAsIs, shown: seen.shown })
  }

  return (
    <LandFrame
      title={title}
      description={<span className='font-mono text-[11.5px]'>{branch}</span>}
      actions={
        <>
          <Button variant='outline' onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button autoFocus disabled={seen === null || seen.problem !== null} onClick={handleMerge}>
            {isAsIs ? (
              <Trans>Merge anyway</Trans>
            ) : (
              <Plural value={landed.length} one='Merge # job' other='Merge # jobs' />
            )}
          </Button>
        </>
      }
    >
      {view === null ? <Looking /> : null}
      {view && 'error' in view ? <p className='text-warn'>{view.error}</p> : null}
      <ul aria-label={t`Jobs on this branch`} className='flex flex-col gap-1'>
        {landed.map((job) => (
          <li key={job.id} className='wrap-anywhere text-foreground'>
            {job.title}
            <Unproven job={job} />
          </li>
        ))}
      </ul>
      <Lines lines={lines} />
    </LandFrame>
  )
}
