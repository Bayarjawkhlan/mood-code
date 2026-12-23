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
import type { LandOthers } from '@/lib/ipc'
import { outsiderName } from '../asker'
import { focusOpener, lastPlace } from '../board-dom'
import { useJobDialogs } from '../dialogs'
import type { LandAsk } from '../dialogs'
import { firstLabel, landProblemLabel, notAloneLabel } from '../labels'
import { whyNotAlone } from '../land'
import type { NotAlone } from '../land'
import {
  askToLand,
  askToLandNight,
  jobsOnNight,
  landAll,
  landRulesOf,
  landTargetOf,
  landsAsIs,
  letAgentMerge,
  lookAtMerge,
  lookAtNight,
  othersBeforeAll,
  readyToLand
} from '../landing'
import { errorText } from '../now'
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

const Behind = ({ behind, target, hasCheck }: { behind: number; target: string; hasCheck: boolean }) => {
  if (behind === 0) return null
  return (
    <p>
      {hasCheck ? (
        <Plural
          value={behind}
          one={`${target} has # newer commit. Mood Code takes it in first and checks the result again, which takes a while.`}
          other={`${target} has # newer commits. Mood Code takes them in first and checks the result again, which takes a while.`}
        />
      ) : (
        <Plural
          value={behind}
          one={`${target} has # newer commit. Mood Code takes it in first.`}
          other={`${target} has # newer commits. Mood Code takes them in first.`}
        />
      )}
    </p>
  )
}

const OthersFirst = ({ others, target }: { others: LandOthers | null; target: string }) =>
  others ? <p>{firstLabel(others, target)}</p> : null

const Foreign = ({ count, job }: { count: number; job: Job }) =>
  count > 0 ? (
    <p className='text-warn'>
      <Plural
        value={count}
        one='# of these commits is not its own: it was on the branch the job began on.'
        other='# of these commits are not its own: they were on the branch the job began on.'
      />
    </p>
  ) : job.bringsOthers ? (
    <p className='text-warn'>{notAloneLabel({ kind: 'bringsOthers' })}</p>
  ) : null

const whyAsIs = (job: Job): NotAlone => {
  const why = whyNotAlone(
    { ...job, request: null, textBy: null, isHeldBack: false, bringsOthers: false },
    landRulesOf(job)
  )
  return why === null || why.kind === 'risk' || why.kind === 'inputsChanged' ? { kind: 'notChecked' } : why
}

// A recipe without a check or a review asks for none, and the list still says that there was none.
const unproven = (job: Job) => {
  const why = whyNotAlone(
    { ...job, request: null, textBy: null, isHeldBack: false, bringsOthers: false },
    landRulesOf(job)
  )
  return why === null || why.kind === 'risk' || why.kind === 'inputsChanged' ? null : notAloneLabel(why)
}

const Unproven = ({ job }: { job: Job }) => {
  const why = unproven(job)

  return why === null ? null : <span className='text-warn'> · {why}</span>
}

const MergeJob = ({ jobId, onClose }: { jobId: string; onClose: () => void }) => {
  const job = useJobs((state) => state.jobs.find((candidate) => candidate.id === jobId))
  const target = job ? (landTargetOf(job) ?? '') : ''
  const view = useLook(() => lookAtMerge(jobId, target), jobId)

  if (!job) return null
  const { title, change, textBy } = job
  const isAsIs = landsAsIs(job)
  const asker = outsiderName(job)
  const problem = view && 'problem' in view ? view.problem : null
  const look = view && 'look' in view ? view.look : null
  const isConflict = problem?.kind === 'conflict'
  const added = change?.added ?? 0
  const removed = change?.removed ?? 0

  const handleMerge = () => {
    onClose()
    askToLand(jobId, { isAsIs })
  }

  const handleAgent = () => {
    onClose()
    void letAgentMerge(jobId, target)
  }

  return (
    <LandFrame
      title={<Trans>Merge into {target}?</Trans>}
      description={title}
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
            <Button autoFocus disabled={look === null || problem !== null} onClick={handleMerge}>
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
          {look.uncommitted ? (
            <>
              {'. '}
              <Plural
                value={look.uncommitted}
                one='# file is not committed yet. Mood Code commits it first.'
                other='# files are not committed yet. Mood Code commits them first.'
              />
            </>
          ) : null}
        </p>
      ) : null}
      {problem ? (
        <p className='wrap-anywhere text-warn'>{landProblemLabel(problem, target)}</p>
      ) : look ? (
        <>
          <OthersFirst others={look.others} target={target} />
          <Behind behind={look.behind} target={target} hasCheck={!isAsIs} />
        </>
      ) : null}
      <Foreign count={look?.foreign ?? 0} job={job} />
      {isAsIs ? (
        <p className='text-warn'>
          {job.phase.kind === 'stopped' ? (
            <Trans>Its agent was stopped before it had finished. Merging it now is your decision alone.</Trans>
          ) : (
            <Trans>{notAloneLabel(whyAsIs(job))}. Merging it now is your decision alone.</Trans>
          )}
        </p>
      ) : (
        <Weak job={job} />
      )}
      {asker !== null || textBy === null ? null : (
        <p>
          <Trans>The text of this job is by {textBy}. Read the change before you merge it.</Trans>
        </p>
      )}
      {asker === null ? null : (
        <p>
          <Trans>{asker} asked for this job. Read the change before you merge it.</Trans>
        </p>
      )}
      <p className='text-[12px] text-muted-foreground'>
        <Trans>This stays on your Mac. Nothing is pushed.</Trans>
      </p>
    </LandFrame>
  )
}

const Weak = ({ job }: { job: Job }) => {
  const why = unproven(job)

  if (why === null) return null
  return (
    <p className='text-warn'>
      <Trans>{why}. Its recipe does not ask for it.</Trans>
    </p>
  )
}

const MergeAll = ({ projectId, onClose }: { projectId: ProjectId; onClose: () => void }) => {
  const { t } = useLingui()
  const views = useJobs((state) => state.views)
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === projectId))

  const ready = readyToLand(projectId, views)
  const isGoing = (job: Job) => !landsAsIs(job) && job.landing?.problem?.kind !== 'conflict'
  const going = ready.filter(isGoing)
  const left = ready.filter((job) => !isGoing(job))
  const targets = [...new Set(going.map((job) => landTargetOf(job) ?? ''))].join(', ')
  const count = going.length
  const view = useLook(() => othersBeforeAll(going.map((job) => job.id)), projectId)
  const firsts = Array.isArray(view) ? view : null

  const handleMerge = () => {
    onClose()
    landAll(going.map((job) => job.id))
  }

  return (
    <LandFrame
      title={
        <Plural
          value={count}
          one={`Merge # job into ${targets}?`}
          other={`Merge # jobs into ${targets}, one by one?`}
        />
      }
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
            {left.map((job) => (
              <li key={job.id} className='wrap-anywhere'>
                {job.title}{' '}
                <span className='text-muted-foreground'>
                  ·{' '}
                  {job.landing?.problem?.kind === 'conflict'
                    ? landProblemLabel(job.landing.problem, job.landing.target)
                    : notAloneLabel(whyAsIs(job))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {view === null ? <Looking /> : null}
      {view && 'error' in view ? <p className='text-warn'>{view.error}</p> : null}
      {firsts?.map(({ target, others }) => (
        <OthersFirst key={target} others={others} target={target} />
      ))}
      <p>
        <Trans>
          Each one is checked again when the one before it changed something. It stops at the first problem, and you can
          undo all of it until you push.
        </Trans>
      </p>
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
  const problem = view && 'problem' in view ? view.problem : null
  const look = view && 'look' in view ? view.look : null
  const didCheckFail = night.finish?.problem?.kind === 'checkFailed'

  const handleMerge = () => {
    onClose()
    askToLandNight(night, { isAsIs: didCheckFail })
  }

  return (
    <LandFrame
      title={<Trans>Merge the landing branch into {base}?</Trans>}
      description={<span className='font-mono text-[11.5px]'>{branch}</span>}
      actions={
        <>
          <Button variant='outline' onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button autoFocus disabled={look === null || problem !== null} onClick={handleMerge}>
            {didCheckFail ? (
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
      {problem ? (
        <p className='wrap-anywhere text-warn'>{landProblemLabel(problem, base)}</p>
      ) : look ? (
        <>
          <OthersFirst others={look.others} target={base} />
          <Behind behind={look.behind} target={base} hasCheck={command !== null && !didCheckFail} />
        </>
      ) : null}
      {didCheckFail ? (
        <p className='text-warn'>
          <Trans>The check failed on the whole branch. Merging it now is your decision alone.</Trans>
        </p>
      ) : null}
      <p className='text-[12px] text-muted-foreground'>
        <Trans>This stays on your Mac. Nothing is pushed.</Trans>
      </p>
    </LandFrame>
  )
}
