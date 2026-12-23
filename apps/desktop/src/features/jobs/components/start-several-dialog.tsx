import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { fromLocalInput, toLocalInput } from '@/features/schedules/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectId } from '@/features/workspace/types'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { focusCard } from '../board-dom'
import { LIMIT_RANGE } from '../constants'
import { useJobDialogs } from '../dialogs'
import { landNote, severalLabel, stopperLabel, whenLabel } from '../labels'
import { alsoMoved, atOnce, canRunOnAuto, planSeveral, stoppersOf, waveCount, worldWith } from '../several'
import type { Stopper } from '../several'
import { useJobs } from '../store'
import { EVENING_HOUR, nextAt, nextHour } from '../times'
import type { Job } from '../types'
import { useAwake } from '../use-awake'
import { defaultProjectId, queueSeveral, severalWorld } from '../utils'
import { AwakeHint } from './awake-hint'
import { DetailPart } from './detail-part'
import { Stepper } from './stepper'

export const StartSeveralDialog = () => {
  const starting = useJobDialogs((state) => state.starting)
  const setStarting = useJobDialogs((state) => state.setStarting)
  const [startedId, setStartedId] = useState<string | null>(null)

  return (
    <Dialog open={starting !== null} onOpenChange={(open) => (open ? null : setStarting(null))}>
      <DialogContent
        className='flex max-h-[86vh] flex-col gap-0 p-0 sm:max-w-xl'
        onCloseAutoFocus={(event) => {
          if (startedId === null) return
          event.preventDefault()
          focusCard(startedId)
          setStartedId(null)
        }}
      >
        {starting ? (
          <StartForm
            offered={starting.offered}
            ticked={starting.ticked}
            onStarted={(id) => {
              setStartedId(id)
              setStarting(null)
            }}
            onCancel={() => setStarting(null)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

type StartFormProps = {
  offered: ReadonlyArray<string>
  ticked: ReadonlyArray<string> | null
  onStarted: (jobId: string) => void
  onCancel: () => void
}

const usuallyTicked = (jobs: ReadonlyArray<Job>) => {
  const usual = defaultProjectId()
  const projectId = jobs.some((job) => job.projectId === usual) ? usual : jobs[0]?.projectId
  return jobs.filter((job) => job.projectId === projectId).map((job) => job.id)
}

const MARKED =
  'relative pl-3.5 text-[12px] leading-[17px] wrap-anywhere text-fg2 before:absolute before:top-[5px] before:left-0 before:size-1.5 before:rounded-full before:bg-warn'

type When = 'now' | 'evening' | 'time'

const StartForm = ({ offered, ticked: given, onStarted, onCancel }: StartFormProps) => {
  const { t } = useLingui()
  const state = useJobs()
  const projects = useWorkspace((workspace) => workspace.projects)
  const clearPicked = useJobDialogs((dialogs) => dialogs.clearPicked)
  const now = useNow(60_000)
  useDateFormat()

  const { limits, views } = state
  const jobs = offered.flatMap((id) => {
    const job = state.jobs.find((candidate) => candidate.id === id)
    return job && job.projectId !== null && views.get(id)?.column === 'pending' ? [job] : []
  })
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(given ?? usuallyTicked(jobs)))
  const [isInWaves, setInWaves] = useState(false)
  const [waveSize, setWaveSize] = useState(() => Math.min(limits.perProject, limits.total))
  const [when, setWhen] = useState<When>('now')
  const [at, setAt] = useState(() => nextHour(now))
  const [putsOwnersLast, setPutsOwnersLast] = useState(false)
  const [passes, setPasses] = useState<ReadonlySet<string>>(new Set())
  const [runsOnAuto, setRunsOnAuto] = useState(false)
  const [collects, setCollects] = useState<ReadonlySet<ProjectId>>(new Set())
  const [unpauses, setUnpauses] = useState(false)

  const evening = nextAt(EVENING_HOUR, now)
  const startAt = when === 'now' ? null : when === 'evening' ? evening : at > now ? at : null
  const how = { waveSize: isInWaves ? waveSize : null, startAt, putsOwnersLast, passes, runsOnAuto, collects, unpauses }
  const today = useMemo(() => severalWorld(state), [state])
  const world = worldWith(how, today)
  const chosen = jobs.filter((job) => ticked.has(job.id))
  const planned = planSeveral(chosen, how, world)
  const stoppers = stoppersOf(planned, how, world)
  const waveOf = new Map(planned.map(({ job, plan }) => [job.id, plan.wave]))
  const count = planned.length
  const { collected, started } = alsoMoved(planned, how, today)
  const projectCount = new Set(chosen.map((job) => job.projectId)).size

  const { mayStop } = useAwake(startAt, now)
  const warnings = count === 0 ? 0 : stoppers.length + (mayStop ? 1 : 0)
  const warningsRef = useRef<HTMLDivElement>(null)
  const showWarnings = () => {
    warningsRef.current?.scrollIntoView({ block: 'end' })
    warningsRef.current?.focus({ preventScroll: true })
  }

  const groups = projects.flatMap((project) => {
    const own = jobs.filter((job) => job.projectId === project.id)
    return own.length > 0 ? [{ project, own }] : []
  })
  const tick = (ids: ReadonlyArray<string>, isOn: boolean) => {
    const next = new Set(ticked)
    for (const id of ids) {
      if (isOn) next.add(id)
      else next.delete(id)
    }
    setTicked(next)
  }

  const handleStart = () => {
    const [first] = planned
    if (!first || !queueSeveral({ planned, passes, runsOnAuto, collects, unpauses })) return
    clearPicked()
    onStarted(first.job.id)
  }

  const fixOf = (stopper: Stopper): { label: ReactNode; run: () => void } | null => {
    switch (stopper.kind) {
      case 'paused':
        return { label: <Trans>Let jobs start</Trans>, run: () => setUnpauses(true) }
      case 'noCheck':
        return {
          label: <Trans>Set a command…</Trans>,
          run: () => useJobDialogs.getState().setCheckFor(stopper.projectId)
        }
      case 'wavesWait':
        return {
          label: <Trans>Collect on a landing branch</Trans>,
          run: () => setCollects(new Set([...collects, stopper.projectId]))
        }
      case 'open':
        return {
          label: <Trans>Do not wait for it</Trans>,
          run: () => setPasses(new Set([...passes, ...stopper.jobs.map((job) => job.id)]))
        }
      case 'ownersInTheWay':
        return { label: <Trans>Put them in the last wave</Trans>, run: () => setPutsOwnersLast(true) }
      case 'asksBefore':
        return stopper.jobs.some(canRunOnAuto)
          ? { label: <Trans>Let them run on Auto</Trans>, run: () => setRunsOnAuto(true) }
          : null
      case 'othersText':
      case 'asksPlan':
        return null
    }
  }

  return (
    <>
      <DialogHeader className='shrink-0 border-b border-line px-5 py-3.5'>
        <DialogTitle>
          <Trans>Start jobs</Trans>
        </DialogTitle>
        <DialogDescription className='text-[12.5px]'>
          <Trans>Each gets its own agent and worktree, and starts by itself.</Trans>
        </DialogDescription>
      </DialogHeader>
      <div className='flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4 text-[13px]'>
        <div className='grid shrink-0 gap-x-8 gap-y-5 sm:grid-cols-2'>
          <DetailPart title={t`How`}>
            <RadioGroup
              value={isInWaves ? 'waves' : 'beside'}
              aria-label={t`How`}
              onValueChange={(value) => setInWaves(value === 'waves')}
              className='gap-2.5'
            >
              <Pick value='beside' label={<Trans>Side by side</Trans>}>
                <Trans>None waits for another.</Trans>
              </Pick>
              <Pick value='waves' label={<Trans>One wave after another</Trans>}>
                <Trans>A wave starts when the one before it is merged or closed.</Trans>
              </Pick>
            </RadioGroup>
            {isInWaves ? (
              <Stepper
                label={t`Jobs in a wave`}
                value={waveSize}
                {...LIMIT_RANGE}
                className='pl-7'
                onChange={setWaveSize}
              />
            ) : null}
          </DetailPart>
          <DetailPart title={t`When`}>
            <RadioGroup
              value={when}
              aria-label={t`When`}
              onValueChange={(value) => setWhen(value === 'evening' || value === 'time' ? value : 'now')}
              className='gap-2.5'
            >
              <Pick value='now' label={<Trans>Now</Trans>} />
              <Pick value='evening' label={whenLabel(evening, now)} />
              <Pick value='time' label={<Trans>At another time</Trans>} />
            </RadioGroup>
            {when === 'time' ? (
              <div className='flex flex-col gap-1.5 pl-7'>
                <Input
                  autoFocus
                  type='datetime-local'
                  aria-label={t`Date and time`}
                  value={toLocalInput(at)}
                  onChange={(event) => setAt(fromLocalInput(event.target.value) ?? at)}
                  className='w-fit'
                />
                {at <= now ? (
                  <p className='text-[12px] text-muted-foreground'>
                    <Trans>That time has passed, so they start right away.</Trans>
                  </p>
                ) : null}
              </div>
            ) : null}
          </DetailPart>
        </div>
        <DetailPart title={t`Which`}>
          {groups.map(({ project, own }) => {
            const ids = own.map((job) => job.id)
            const on = ids.filter((id) => ticked.has(id)).length
            const { name } = project
            return (
              <div key={project.id} className='flex flex-col'>
                <label className='flex items-center gap-2.5 border-b border-line py-1.5 text-fg2'>
                  <Checkbox
                    checked={on === 0 ? false : on === ids.length ? true : 'indeterminate'}
                    aria-label={t`All jobs of ${name}`}
                    onCheckedChange={(checked) => tick(ids, checked === true)}
                  />
                  <ProjectAvatar project={project} size='sm' />
                  <span className='min-w-0 flex-1 truncate'>{name}</span>
                  <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>
                    {on}/{ids.length}
                  </span>
                </label>
                <ul>
                  {own.map((job) => {
                    const wave = waveOf.get(job.id) ?? null
                    return (
                      <li key={job.id} className='border-b border-line last:border-b-0'>
                        <label className='flex items-start gap-2.5 py-1.5'>
                          <Checkbox
                            checked={ticked.has(job.id)}
                            onCheckedChange={(checked) => tick([job.id], checked === true)}
                            className='mt-0.5'
                          />
                          <span className={cn('min-w-0 flex-1 wrap-anywhere', !ticked.has(job.id) && 'text-fg2')}>
                            {job.title}
                          </span>
                          {isInWaves && wave !== null ? (
                            <span className='shrink-0 text-[12px] text-muted-foreground'>
                              <Trans>Wave {wave}</Trans>
                            </span>
                          ) : null}
                        </label>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )
          })}
        </DetailPart>
        {count === 0 ? null : (
          <div
            ref={warningsRef}
            role='group'
            aria-label={t`Good to know`}
            tabIndex={-1}
            className='flex shrink-0 flex-col gap-1.5 outline-none empty:hidden'
          >
            <ul className='flex flex-col gap-1.5 empty:hidden'>
              {stoppers.map((stopper) => {
                const fix = fixOf(stopper)
                const project = 'projectId' in stopper ? projects.find(({ id }) => id === stopper.projectId) : undefined
                return (
                  <li key={`${stopper.kind}/${project?.id ?? ''}`} className={MARKED}>
                    {stopperLabel(stopper, project?.name ?? '', projectCount > 1)}{' '}
                    {fix ? (
                      <button
                        type='button'
                        onClick={fix.run}
                        className='rounded-[2px] text-foreground underline underline-offset-3 focus-ring'
                      >
                        {fix.label}
                      </button>
                    ) : null}
                  </li>
                )
              })}
              {collected > 0 ? (
                <li className={MARKED}>
                  <Plural
                    value={collected}
                    one='# other job in To review also goes onto the landing branch.'
                    other='# other jobs in To review also go onto the landing branch.'
                  />
                </li>
              ) : null}
              {started > 0 ? (
                <li className={MARKED}>
                  <Plural
                    value={started}
                    one='# other job in Waiting can start as well.'
                    other='# other jobs in Waiting can start as well.'
                  />
                </li>
              ) : null}
            </ul>
            <AwakeHint at={startAt} now={now} className={MARKED} />
          </div>
        )}
      </div>
      <div className='flex shrink-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-line px-5 py-3 text-[13px]'>
        <p role='status' className='min-w-0 flex-1 basis-64 text-foreground'>
          {count === 0 ? (
            <Trans>Tick the jobs that should start.</Trans>
          ) : (
            <>
              {severalLabel({ count, running: atOnce(planned, world), waves: waveCount(planned), startAt }, now)}{' '}
              {landNote([...new Set(chosen.map((job) => world.rulesOf(job).mode))])}
            </>
          )}
        </p>
        {warnings === 0 ? null : (
          <button
            type='button'
            onClick={showWarnings}
            className='shrink-0 rounded-[2px] text-[12px] text-warn underline underline-offset-3 focus-ring'
          >
            <Plural value={warnings} one='# thing may hold them up' other='# things may hold them up' />
          </button>
        )}
      </div>
      <DialogFooter className='mx-0 mb-0 shrink-0 border-t border-line px-5 py-3'>
        <Button variant='outline' onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
        <Button disabled={count === 0} onClick={handleStart}>
          {startAt === null ? (
            <Plural value={count} one='Start # job' other='Start # jobs' />
          ) : (
            <Plural value={count} one='Plan # job' other='Plan # jobs' />
          )}
        </Button>
      </DialogFooter>
    </>
  )
}

type PickProps = { value: string; label: ReactNode; children?: ReactNode }

const Pick = ({ value, label, children }: PickProps) => (
  <label className='flex items-start gap-3'>
    <RadioGroupItem value={value} className='mt-0.5 border-muted-foreground' />
    <span className='flex min-w-0 flex-col'>
      <span className='text-foreground'>{label}</span>
      {children ? <span className='text-[12px] leading-4 text-muted-foreground'>{children}</span> : null}
    </span>
  </label>
)
