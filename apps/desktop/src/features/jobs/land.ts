import type { JobRisk } from '@/lib/ipc'
import { outsiderOf } from './asker'
import { LAND_RETRY_MS, NIGHT_MS } from './constants'
import { currentCheck, currentReview, hasObjections } from './gate'
import { hasStage } from './recipes'
import type { Job, JobLanding, JobView, LandMode, LandTidy, MergeRecord, Night, Recipe } from './types'

// What may land, and when. A rule never lands anything that a check and a review did not both let through on the very
// files that would land; the owner's click may, after a dialog that says so.

export type LandRules = {
  mode: LandMode
  recipe: Recipe
  // The check the user confirmed for the project.
  command: string | null
}

export type NotAlone =
  | { kind: 'asker' }
  | { kind: 'textBy'; name: string }
  | { kind: 'heldBack' }
  | { kind: 'bringsOthers' }
  | { kind: 'folder' }
  | { kind: 'notChecked' }
  | { kind: 'notReviewed' }
  | { kind: 'inputsChanged' }
  | { kind: 'risk'; found: ReadonlyArray<JobRisk> }

type Judged = Pick<
  Job,
  'request' | 'textBy' | 'isHeldBack' | 'bringsOthers' | 'work' | 'change' | 'check' | 'review' | 'risk'
>

const hasPassedCheck = (job: Judged, { recipe, command }: LandRules) =>
  hasStage(recipe, 'check') && command !== null && currentCheck(job, command, 0)?.outcome === 'passed'

const hasPassedReview = (job: Judged, { recipe }: LandRules) => {
  const review = hasStage(recipe, 'review') ? currentReview(job, 0) : null
  return review?.verdict === 'pass' && !hasObjections(review)
}

// Why a rule leaves it to the owner; null when it may land by itself.
export const whyNotAlone = (job: Judged, rules: LandRules): NotAlone | null => {
  if (outsiderOf(job) !== null) return { kind: 'asker' }
  if (job.textBy !== null) return { kind: 'textBy', name: job.textBy }
  if (job.isHeldBack) return { kind: 'heldBack' }
  if (job.bringsOthers) return { kind: 'bringsOthers' }
  const { change } = job
  if (job.work === null || change?.snapshot == null || change.notCommitted !== null) return { kind: 'folder' }
  if (!hasPassedCheck(job, rules)) return { kind: 'notChecked' }
  if (!hasPassedReview(job, rules)) return { kind: 'notReviewed' }
  if (change.inputs.length > 0) return { kind: 'inputsChanged' }
  if (rules.mode === 'lowRisk' && job.risk !== null && job.risk.commit === change.snapshot && job.risk.found.length > 0)
    return { kind: 'risk', found: job.risk.found }
  return null
}

// Everything the job's own recipe asks for is there, so the owner can merge it without a second thought.
export const isVouched = (job: Judged, rules: LandRules) =>
  job.change?.snapshot != null &&
  job.change.notCommitted === null &&
  (!hasStage(rules.recipe, 'check') || hasPassedCheck(job, rules)) &&
  (!hasStage(rules.recipe, 'review') || hasPassedReview(job, rules))

export const canLand = (job: Pick<Job, 'work' | 'landed' | 'phase'>, view: JobView | undefined) =>
  job.work !== null &&
  job.landed === null &&
  (job.phase.kind === 'handedIn' || job.phase.kind === 'stopped') &&
  view?.group !== 'finished' &&
  view?.isOpen === false

export type LaneWorld = {
  now: number
  // Nothing lands by a rule while the factory is paused.
  isPaused: boolean
  jobs: ReadonlyArray<Job>
  views: ReadonlyMap<string, JobView>
  rulesOf: (job: Job) => LandRules
}

// Whether a rule tries its merge now. It has nothing to go by but the rules as they are at that moment.
export const isRuleDue = ({ landing, phase }: Pick<Job, 'landing' | 'phase'>, now: number) => {
  if (phase.kind !== 'handedIn') return false
  if (landing === null) return true
  const { by, problem, at } = landing
  return by === 'rule' && (problem === null || (problem.kind === 'blocked' && now - at >= LAND_RETRY_MS))
}

export const mayRuleLand = (job: Judged, rules: LandRules) => rules.mode !== 'ask' && whyNotAlone(job, rules) === null

const byTurn = (a: Job, b: Job) => (a.wave ?? 0) - (b.wave ?? 0) || a.order - b.order || a.createdAt - b.createdAt

// One job per project at a time: the next one is checked against what the last one left. Null while a job that took the
// target in is checked again, because the target must not move under it.
export const nextToLand = (projectId: string, world: LaneWorld): Job | null => {
  const jobs = world.jobs.filter((job) => job.projectId === projectId && job.work !== null)
  const isCheckedAgain = jobs.some((job) => job.landing?.problem === null && job.phase.kind === 'running')
  if (isCheckedAgain) return null
  const ready = jobs.filter((job) => canLand(job, world.views.get(job.id)))
  const [asked] = ready
    .filter(({ landing }) => landing?.by === 'owner' && landing.problem === null)
    .toSorted((a, b) => (a.landing?.at ?? 0) - (b.landing?.at ?? 0) || byTurn(a, b))
  if (asked) return asked
  if (world.isPaused) return null
  // One that was sent through the check again goes on before another starts.
  const begun = ({ landing }: Job) => Number(landing?.problem === null)
  return (
    ready
      .filter((job) => isRuleDue(job, world.now) && mayRuleLand(job, world.rulesOf(job)))
      .toSorted((a, b) => begun(b) - begun(a) || byTurn(a, b))[0] ?? null
  )
}

// A night runs past midnight, so its date is the one it began on.
export const nightDate = (now: number) => {
  const date = new Date(now - NIGHT_MS)
  const two = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

export const nightNow = (nights: ReadonlyArray<Night>, projectId: string, now: number) =>
  nights.findLast(
    (night) =>
      night.projectId === projectId &&
      night.finish === null &&
      (nightDate(night.at) === nightDate(now) || now - night.lastAt < NIGHT_MS)
  ) ?? null

type Landings = {
  jobs: ReadonlyArray<Job>
  nights: ReadonlyArray<Night>
  merges: Readonly<Record<string, MergeRecord>>
  tidies: ReadonlyArray<LandTidy>
}

const CUT_OFF = {
  move: null,
  rounds: 0,
  problem: { kind: 'cutOff', obstacle: null, left: [] as Array<string> }
} as const

const isUnderWay = ({ move, problem }: Pick<JobLanding, 'move' | 'problem'>) => move !== null || problem === null

// For what was read from the disk: no merge or undo the owner had asked for goes on by itself, however short the app
// was away. A rule may take its job up again, with every condition checked anew.
export const afterQuit = ({ jobs, nights, merges, tidies }: Landings) => {
  const cut: Array<LandTidy> = []
  const add = (tidy: Omit<LandTidy, 'batch' | 'jobId' | 'night' | 'isUndo' | 'triedAt'> & Partial<LandTidy>) =>
    cut.push({ batch: null, jobId: null, night: null, isUndo: false, triedAt: null, ...tidy })
  return {
    jobs: jobs.map((job): Job => {
      const { landing, projectId } = job
      if (!landing || !isUnderWay(landing)) return job
      const { by, target, batch, move } = landing
      if (move && projectId !== null) add({ projectId, by, target, batch, move, jobId: job.id })
      return { ...job, landing: by === 'owner' ? { ...landing, ...CUT_OFF } : null }
    }),
    nights: nights.map((night): Night => {
      const { finish, projectId, base, branch } = night
      if (!finish || !isUnderWay(finish)) return night
      const { move } = finish
      if (move) add({ projectId, by: 'owner', target: base, move, night: branch })
      return { ...night, finish: { ...finish, ...CUT_OFF } }
    }),
    merges: Object.fromEntries(
      Object.entries(merges).map(([projectId, record]): [string, MergeRecord] => {
        if (!record.isUndoing) return [projectId, record]
        const { target, from, commit } = record
        add({ projectId, by: 'owner', target, move: { from: commit, commit: from }, isUndo: true })
        return [projectId, { ...record, isUndoing: false, cutOff: { obstacle: null, left: [] } }]
      })
    ),
    tidies: [...tidies, ...cut]
  }
}
