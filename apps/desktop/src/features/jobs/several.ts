import type { ProjectId } from '@/features/workspace/types'
import type { Access } from '@/lib/ipc'
import { outsiderOf } from './asker'
import { stuckWhy } from './engine'
import { canLand, mayRuleLand, whyNotAlone } from './land'
import type { LandRules } from './land'
import { hasStage } from './recipes'
import type { FactoryLimits, Job, JobView, LandMode, QueuePlan } from './types'

export type HowSeveral = {
  // How many jobs go into a wave. Null runs them side by side.
  waveSize: number | null
  startAt: number | null
  // Jobs that a rule never merges go into the last wave, where nobody waits for them.
  putsOwnersLast: boolean
  // Open jobs of earlier days that the new waves do not wait for.
  passes: ReadonlySet<string>
  runsOnAuto: boolean
  // Projects that change to a landing branch with this start, and whether a paused factory goes on with it.
  collects: ReadonlySet<ProjectId>
  unpauses: boolean
}

export type SeveralWorld = {
  isPaused: boolean
  limits: FactoryLimits
  jobs: ReadonlyArray<Job>
  views: ReadonlyMap<string, JobView>
  sharedProjects: ReadonlySet<string>
  rulesOf: (job: Job) => LandRules
  accessOf: (job: Job) => Access
  readsOnly: (job: Job) => boolean
  openWaveOf: (projectId: ProjectId) => number
}

export type PlannedStart = { job: Job; plan: QueuePlan }

export type Stopper =
  | { kind: 'paused' }
  | { kind: 'noCheck'; projectId: ProjectId; wave: number | null }
  | { kind: 'wavesWait'; projectId: ProjectId; mode: Exclude<LandMode, 'collect'>; wave: number }
  | { kind: 'open'; projectId: ProjectId; jobs: ReadonlyArray<Job>; wave: number }
  | { kind: 'ownersInTheWay'; projectId: ProjectId; jobs: ReadonlyArray<Job>; wave: number }
  | { kind: 'asksBefore'; jobs: ReadonlyArray<Job> }
  | { kind: 'othersText'; jobs: ReadonlyArray<Job> }
  | { kind: 'asksPlan'; jobs: ReadonlyArray<Job> }

// How things stand once Start was pressed.
export const worldWith = (
  { collects, unpauses }: Pick<HowSeveral, 'collects' | 'unpauses'>,
  world: SeveralWorld
): SeveralWorld => ({
  ...world,
  isPaused: world.isPaused && !unpauses,
  rulesOf: (job) => {
    const rules = world.rulesOf(job)
    return job.projectId !== null && collects.has(job.projectId) ? { ...rules, mode: 'collect' } : rules
  }
})

const byProject = (jobs: ReadonlyArray<Job>) => {
  const groups = new Map<ProjectId, Array<Job>>()
  for (const job of jobs)
    if (job.projectId !== null) groups.set(job.projectId, [...(groups.get(job.projectId) ?? []), job])
  return groups
}

const isOwnersToMerge = (job: Job, { sharedProjects, rulesOf }: SeveralWorld) => {
  const { recipe } = rulesOf(job)
  return (
    outsiderOf(job) !== null ||
    job.textBy !== null ||
    job.isHeldBack ||
    recipe.planAsks ||
    !hasStage(recipe, 'check') ||
    !hasStage(recipe, 'review') ||
    (job.projectId !== null && sharedProjects.has(job.projectId))
  )
}

const inWaves = (jobs: ReadonlyArray<Job>, size: number) =>
  Array.from({ length: Math.ceil(jobs.length / size) }, (_, index) => jobs.slice(index * size, (index + 1) * size))

export const planSeveral = (
  jobs: ReadonlyArray<Job>,
  { waveSize, startAt, putsOwnersLast }: HowSeveral,
  world: SeveralWorld
): Array<PlannedStart> =>
  [...byProject(jobs)].flatMap(([projectId, own]) => {
    const first = world.openWaveOf(projectId)
    if (waveSize === null)
      return own.map((job) => ({ job, plan: { wave: startAt === null ? first : null, after: [], startAt } }))
    const last = putsOwnersLast ? own.filter((job) => isOwnersToMerge(job, world)) : []
    const waves = [
      ...inWaves(
        own.filter((job) => !last.includes(job)),
        waveSize
      ),
      ...(last.length > 0 ? [last] : [])
    ]
    return waves.flatMap((wave, index) =>
      wave.map((job) => ({ job, plan: { wave: first + index, after: [], startAt } }))
    )
  })

export const waveCount = (planned: ReadonlyArray<PlannedStart>) =>
  Math.max(
    1,
    ...[...byProject(planned.map(({ job }) => job)).keys()].map(
      (id) => new Set(planned.flatMap(({ job, plan }) => (job.projectId === id ? [plan.wave] : []))).size
    )
  )

export const atOnce = (planned: ReadonlyArray<PlannedStart>, { limits, sharedProjects }: SeveralWorld) => {
  const rooms = [...byProject(planned.map(({ job }) => job))].map(([projectId, jobs]) => {
    const waves = new Map<number | null, number>()
    for (const { job, plan } of planned) if (jobs.includes(job)) waves.set(plan.wave, (waves.get(plan.wave) ?? 0) + 1)
    return Math.min(sharedProjects.has(projectId) ? 1 : limits.perProject, Math.max(...waves.values()))
  })
  return Math.min(
    limits.total,
    rooms.reduce((sum, room) => sum + room, 0)
  )
}

// Whether the job stays where it is until the owner looks at it, and with it every later wave.
const waitsForOwner = (job: Job, view: JobView, world: SeveralWorld) => {
  if (stuckWhy(view) !== null) return true
  if (view.group !== 'toReview') return false
  const rules = world.rulesOf(job)
  return rules.mode === 'ask' || whyNotAlone(job, rules) !== null
}

// What the choices in the sheet do to jobs that are not in it.
export const alsoMoved = (
  planned: ReadonlyArray<PlannedStart>,
  { collects, unpauses }: Pick<HowSeveral, 'collects' | 'unpauses'>,
  world: SeveralWorld
) => {
  const picked = new Set(planned.map(({ job }) => job.id))
  const projects = new Set(planned.map(({ job }) => job.projectId))
  const next = worldWith({ collects, unpauses }, world)
  const others = world.jobs.filter((job) => !picked.has(job.id))
  const collected = others.filter((job) => {
    if (job.projectId === null || !collects.has(job.projectId) || !projects.has(job.projectId)) return false
    const isFree = job.phase.kind === 'handedIn' && job.landing?.by !== 'owner'
    return isFree && canLand(job, world.views.get(job.id)) && mayRuleLand(job, next.rulesOf(job))
  })
  const started = others.filter((job) => job.phase.kind === 'queued' && job.startAt === null)
  return { collected: collected.length, started: world.isPaused && unpauses ? started.length : 0 }
}

// Someone else's job keeps the access they have, one with someone else's text always asks, and one that ran before goes on with the access of its thread.
export const canRunOnAuto = (job: Job) => outsiderOf(job) === null && job.textBy === null && job.threadId === null

export const mayStopToAsk = (access: Access) => access === 'supervised' || access === 'autoEdits'

// What would keep the jobs from running or the later waves from starting while nobody is there.
export const stoppersOf = (
  planned: ReadonlyArray<PlannedStart>,
  how: HowSeveral,
  world: SeveralWorld
): Array<Stopper> => {
  const stoppers: Array<Stopper> = world.isPaused ? [{ kind: 'paused' }] : []
  const picked = new Set(planned.map(({ job }) => job.id))
  const asking = planned.flatMap(({ job }) => {
    // An agent that only reads is refused instead of asking.
    return mayStopToAsk(world.accessOf(job)) && !world.readsOnly(job) && !(how.runsOnAuto && canRunOnAuto(job))
      ? [job]
      : []
  })
  const usual = asking.filter((job) => job.textBy === null)
  const others = asking.filter((job) => job.textBy !== null)
  if (usual.length > 0) stoppers.push({ kind: 'asksBefore', jobs: usual })
  if (others.length > 0) stoppers.push({ kind: 'othersText', jobs: others })
  const planning = planned.flatMap(({ job }) => (world.rulesOf(job).recipe.planAsks && job.plan === null ? [job] : []))
  if (planning.length > 0) stoppers.push({ kind: 'asksPlan', jobs: planning })
  for (const [projectId, own] of byProject(planned.map(({ job }) => job))) {
    const [first] = own
    if (!first) continue
    const { mode, command } = world.rulesOf(first)
    const inProject = planned.filter(({ job }) => job.projectId === projectId)
    const waves = [...new Set(inProject.flatMap(({ plan }) => plan.wave ?? []))].toSorted((a, b) => a - b)
    const second = waves[1]
    const lastWave = waves.at(-1)
    const isChecked = own.some((job) => hasStage(world.rulesOf(job).recipe, 'check'))
    if (command === null && isChecked)
      stoppers.push({ kind: 'noCheck', projectId, wave: mode === 'ask' ? null : (second ?? null) })
    if (second === undefined || lastWave === undefined) continue
    if (mode !== 'collect') stoppers.push({ kind: 'wavesWait', projectId, mode, wave: second })
    if (mode === 'ask') continue
    const open = world.jobs.filter((job) => {
      const view = world.views.get(job.id)
      const isEarlier = job.projectId === projectId && job.wave !== null && job.wave < lastWave
      if (!isEarlier || picked.has(job.id) || how.passes.has(job.id) || !view) return false
      return (
        view.column !== 'pending' && view.group !== 'finished' && job.landed === null && waitsForOwner(job, view, world)
      )
    })
    if (open.length > 0) stoppers.push({ kind: 'open', projectId, jobs: open, wave: second })
    const owners = inProject.filter(
      ({ job, plan }) => plan.wave !== null && plan.wave < lastWave && isOwnersToMerge(job, world)
    )
    if (owners.length > 0)
      stoppers.push({
        kind: 'ownersInTheWay',
        projectId,
        jobs: owners.map(({ job }) => job),
        wave: Math.min(...owners.map(({ plan }) => plan.wave ?? 0)) + 1
      })
  }
  return stoppers
}
