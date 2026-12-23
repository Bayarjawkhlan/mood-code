import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { ChevronDownIcon } from 'lucide-react'
import { MERGE_SHOWN_MS } from '../constants'
import { useJobDialogs } from '../dialogs'
import { landModeLabel, landProblemLabel, undoCutOffLabel, whenLabel } from '../labels'
import { cancelLandNight, jobsOnNight, landsAsIs, leaveMerged, readyToLand, undoMerge } from '../landing'
import { useJobs } from '../store'
import type { MergeRecord, Night } from '../types'

const isShown = (record: MergeRecord | undefined, now: number): record is MergeRecord =>
  record !== undefined && (record.cutOff !== null || now - record.at < MERGE_SHOWN_MS)

// One line per project: how finished jobs get into it, and what waits to be merged there.
export const LandBar = ({ now }: { now: number }) => {
  const jobs = useJobs((state) => state.jobs)
  const nights = useJobs((state) => state.nights)
  const merges = useJobs((state) => state.merges)
  const modes = useJobs((state) => state.landModes)
  const filter = useJobs((state) => state.projectFilter)
  const projects = useWorkspace((state) => state.projects)

  const withJobs = new Set(jobs.flatMap((job) => (job.projectId === null ? [] : [job.projectId])))
  const isBusy = ({ id }: Project) => {
    const record = merges[id]
    return (
      nights.some((night) => night.projectId === id && jobsOnNight(night, jobs).length > 0) ||
      readyToLand(id).length > 1 ||
      isShown(record, now) ||
      (modes[id] !== undefined && modes[id] !== 'ask' && withJobs.has(id))
    )
  }
  const shown = projects.filter((project) =>
    filter === null ? withJobs.has(project.id) && (withJobs.size === 1 || isBusy(project)) : project.id === filter
  )
  if (shown.length === 0) return null
  return (
    <ul className='max-h-[30vh] shrink-0 overflow-y-auto border-b border-line'>
      {shown.map((project) => (
        <LandRow key={project.id} project={project} now={now} />
      ))}
    </ul>
  )
}

const LandRow = ({ project, now }: { project: Project; now: number }) => {
  const { t } = useLingui()
  const jobs = useJobs((state) => state.jobs)
  const views = useJobs((state) => state.views)
  const mode = useJobs((state) => state.landModes[project.id] ?? 'ask')
  const nights = useJobs((state) => state.nights)
  const record = useJobs((state) => state.merges[project.id])
  const setLandAsk = useJobDialogs((state) => state.setLandAsk)

  const { id: projectId, name } = project
  const open = nights.filter((night) => night.projectId === projectId && jobsOnNight(night, jobs).length > 0)
  const ready = readyToLand(projectId, views)
  const merging = jobs.find(
    (job) => job.projectId === projectId && job.landing?.problem === null && job.phase.kind !== 'finished'
  )
  return (
    <li className='flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-5 py-1.5 text-[12.5px] text-fg2 last:border-b-0'>
      <span className='flex min-w-0 items-center gap-1.5'>
        <ProjectAvatar project={project} size='sm' />
        <span className='max-w-40 truncate text-foreground'>{name}</span>
      </span>
      <button
        type='button'
        aria-label={t`When a job in ${name} is finished: ${landModeLabel(mode)}`}
        onClick={() => setLandAsk({ kind: 'rules', projectId })}
        className='flex items-center gap-1 rounded-[2px] text-muted-foreground focus-ring hover:text-foreground'
      >
        {landModeLabel(mode)}
        <ChevronDownIcon aria-hidden className='size-3' />
      </button>
      <span className='ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1'>
        {merging ? (
          <Doing>
            <Trans>Merging “{merging.title}”</Trans>
          </Doing>
        ) : ready.length > 1 ? (
          <>
            <span className='text-muted-foreground'>
              <Plural value={ready.length} one='# ready to merge' other='# ready to merge' />
            </span>
            {ready.some((job) => !landsAsIs(job)) ? (
              <Button size='xs' variant='outline' onClick={() => setLandAsk({ kind: 'all', projectId })}>
                <Trans>Merge all ready…</Trans>
              </Button>
            ) : null}
          </>
        ) : null}
        {open.map((night) => (
          <NightLine key={night.branch} night={night} count={jobsOnNight(night, jobs).length} />
        ))}
        {isShown(record, now) ? <LastMerge record={record} projectId={projectId} now={now} /> : null}
      </span>
    </li>
  )
}

const Doing = ({ children }: { children: ReactNode }) => (
  <span role='status' className='flex min-w-0 items-center gap-1.5 text-muted-foreground'>
    <StatusRing state='working' className='size-3' />
    <span className='max-w-64 truncate'>{children}</span>
  </span>
)

const NightLine = ({ night, count }: { night: Night; count: number }) => {
  const setLandAsk = useJobDialogs((state) => state.setLandAsk)

  const { branch, base, finish } = night
  const problem = finish?.problem ?? null
  const isMerging = finish !== null && problem === null
  if (isMerging)
    return (
      <Doing>
        <Trans>
          Merging {branch} into {base}
        </Trans>
      </Doing>
    )
  return (
    <span className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'>
      <span className={cn('min-w-0 wrap-anywhere', problem ? 'text-warn' : 'text-muted-foreground')}>
        {problem ? (
          landProblemLabel(problem, base)
        ) : (
          <Plural value={count} one={`# job on ${branch}`} other={`# jobs on ${branch}`} />
        )}
      </span>
      <Button size='xs' onClick={() => setLandAsk({ kind: 'night', night })}>
        {problem === null ? (
          <Trans>Merge into {base}…</Trans>
        ) : problem.kind === 'cutOff' ? (
          <Trans>Merge again…</Trans>
        ) : (
          <Trans>Look again…</Trans>
        )}
      </Button>
      {problem ? (
        <Button size='xs' variant='ghost' onClick={() => cancelLandNight(night)}>
          <Trans>Leave it</Trans>
        </Button>
      ) : null}
    </span>
  )
}

const LastMerge = ({ record, projectId, now }: { record: MergeRecord; projectId: string; now: number }) => {
  const { target, at, jobs, isUndoing, cutOff } = record
  const when = whenLabel(at, now)
  if (cutOff)
    return (
      <span className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'>
        <span className='min-w-0 wrap-anywhere text-warn'>{undoCutOffLabel(cutOff, target)}</span>
        <Button size='xs' onClick={() => void undoMerge(projectId)}>
          <Trans>Undo again</Trans>
        </Button>
        <Button size='xs' variant='ghost' onClick={() => leaveMerged(projectId)}>
          <Trans>Leave it</Trans>
        </Button>
      </span>
    )
  return (
    <span className='flex items-center gap-2 text-muted-foreground'>
      <Plural
        value={jobs.length}
        one={`Merged # job into ${target}, ${when}`}
        other={`Merged # jobs into ${target}, ${when}`}
      />
      <Button size='xs' variant='ghost' disabled={isUndoing} onClick={() => void undoMerge(projectId)}>
        <Trans>Undo</Trans>
      </Button>
    </span>
  )
}
