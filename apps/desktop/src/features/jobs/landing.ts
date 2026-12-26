import { plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useSettings } from '@/features/settings/store'
import { sendPrompt } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { settleThread } from '@/features/workspace/utils'
import { defaultBase } from '@/features/worktrees/utils'
import { ipc } from '@/lib/ipc'
import type { LandLook, LandOthers, LandRecovered } from '@/lib/ipc'
import { worksForJob } from './asker'
import { LAND_RETRY_MS, MAX_LAND_ROUNDS, MAX_MERGE_FIXES, MERGE_SHOWN_MS } from './constants'
import { readChange } from './gatekeeper'
import { landProblemLabel, notAloneLabel, undoCutOffLabel } from './labels'
import { canLand, isRuleDue, isVouched, mayRuleLand, nextToLand, nightDate, nightNow, whyNotAlone } from './land'
import type { LandRules, LaneWorld, NotAlone } from './land'
import { tellOf } from './notices'
import { changeJob, errorText, findJob, findThread, outdated, projectOf, refresh, saveFirst, stopBatch } from './now'
import { conflictPrompt } from './prompts'
import { recipeOf } from './recipes'
import { isReadOnlyJob, useJobs, withEvent } from './store'
import type {
  CutOff,
  Job,
  JobChange,
  JobLanding,
  JobView,
  LandBlock,
  LandMode,
  LandMove,
  LandProblem,
  LandShown,
  LandTidy,
  MergeRecord,
  Night
} from './types'

// Merges finished jobs, one per project at a time. Every step is on the disk before it is taken, and every step begins
// by asking Git where things stand. After a crash the files are put right, and only a rule starts over by itself.
// Nothing here pushes.

const store = () => useJobs.getState()

const landModeOf = (projectId: string | null): LandMode =>
  projectId === null ? 'ask' : (store().landModes[projectId] ?? 'ask')

// Once there is a change, what is asked of it goes by the files, and by the most when nobody knows their kind.
export const landRulesOf = (job: Pick<Job, 'projectId' | 'recipe' | 'kind' | 'wantsReview' | 'change'>): LandRules => ({
  mode: landModeOf(job.projectId),
  recipe: recipeOf({ ...job, kind: job.change ? (job.change.kind ?? 'code') : job.kind }, store().recipes),
  command: job.projectId === null ? null : (store().checks[job.projectId]?.command ?? null)
})

const lanes = new Map<string, string | null>()

export const forgetLanes = () => lanes.clear()

export const landingNow = () => new Set([...lanes.values()].filter((id) => id !== null))

const NO_LANDING = { isAsIs: false, shown: null, move: null, rounds: 0, batch: null, problem: null }

const setLanding = (jobId: string, patch: Partial<JobLanding>) =>
  changeJob(jobId, (job) => (job.landing ? { ...job, landing: { ...job.landing, ...patch } } : job))

const branchNames = async (root: string) => {
  const branches = await ipc.gitBranches(root)
  return new Set(branches.branches.map((branch) => branch.name))
}

const changeNight = (branch: string, projectId: string, change: (night: Night) => Night | null) =>
  store().setNights((nights) =>
    nights.flatMap((night) =>
      night.branch === branch && night.projectId === projectId ? (change(night) ?? []) : [night]
    )
  )

// The branch new jobs of this project start from: tonight's landing branch once there is one.
export const landingBase = (projectId: string) =>
  landModeOf(projectId) === 'collect' ? (nightNow(store().nights, projectId, Date.now())?.branch ?? null) : null

const openNight = async (projectId: string, root: string): Promise<Night> => {
  const now = Date.now()
  const known = nightNow(store().nights, projectId, now)
  if (known && (await branchNames(root)).has(known.branch)) return known
  if (known) changeNight(known.branch, projectId, () => null)
  const base = defaultBase(await ipc.gitBranches(root))
  if (base === null) throw new Error(t`The project has no branch to start a landing branch from.`)
  const wanted = `${useSettings.getState().worktreeBranchPrefix.trim()}landing/${nightDate(now)}`
  const { branch } = await ipc.jobLandingStart(root, wanted, base)
  const night: Night = { projectId, branch, base, at: now, lastAt: now, finish: null }
  store().setNights((nights) => [...nights, night])
  await saveFirst()
  return night
}

// Work that began on a landing branch goes back to it, or it would carry the other jobs of that night along.
const targetOf = async (job: Job, root: string) => {
  const { projectId, work } = job
  if (projectId === null || work === null) throw new Error(t`It has no branch of its own.`)
  const began = store().nights.find((night) => night.projectId === projectId && night.branch === work.base)
  if (began) return began.branch
  return landModeOf(projectId) === 'collect' ? (await openNight(projectId, root)).branch : work.base
}

// Asking for it

const beginLanding = (jobId: string, patch: Pick<JobLanding, 'by' | 'target'> & Partial<JobLanding>) =>
  changeJob(jobId, (job) => ({ ...job, landing: { ...NO_LANDING, at: Date.now(), ...patch } }))

// Asked for, and in the lane or waiting for it.
export const isLanding = ({ landing }: Pick<Job, 'landing'>) => landing !== null && landing.problem === null

type Yes = { isAsIs: boolean; shown: LandShown }

// Whether it was asked for. What nothing vouches for is not, unless whoever asks saw that.
export const askToLand = (jobId: string, { isAsIs, shown }: Yes): boolean => {
  const job = findJob(jobId)
  const target = job && landTargetOf(job)
  if (!job || !target || !canLand(job, store().views.get(jobId)) || isLanding(job)) return false
  if (landsAsIs(job) && !isAsIs) return false
  beginLanding(jobId, { by: 'owner', target, isAsIs, shown })
  refresh()
  return true
}

// Where a click on Merge would take it.
export const landTargetOf = (job: Pick<Job, 'projectId' | 'work'>): string | null => {
  if (job.projectId === null || job.work === null) return null
  return landingBase(job.projectId) ?? job.work.base
}

export const readyToLand = (projectId: string, views: ReadonlyMap<string, JobView> = store().views) =>
  store()
    .jobs.filter(
      (job) => job.projectId === projectId && job.phase.kind === 'handedIn' && canLand(job, views.get(job.id))
    )
    .filter((job) => !isLanding(job))
    .toSorted((a, b) => (a.wave ?? 0) - (b.wave ?? 0) || a.order - b.order)

const baseOfNight = (branch: string, projectId: string | null) =>
  store().nights.find((night) => night.projectId === projectId && night.branch === branch)?.base ?? null

export type MergeView = { look: LandLook; problem: LandProblem | null; shown: LandShown }

// What a merge would meet right now, for the question before it.
export const lookAtMerge = async (jobId: string, target: string): Promise<MergeView> => {
  const job = findJob(jobId)
  const root = job && projectOf(job)?.path
  if (!job?.work || !root) throw new Error(t`It has no branch of its own.`)
  const worktree = findThread(job.threadId)?.worktree?.path ?? null
  const look = await ipc.jobLandLook(
    root,
    worktree,
    job.work.branch,
    target,
    job.baseCommit,
    baseOfNight(target, job.projectId)
  )
  const shown = look.uncommitted
    ? { commit: null, tree: (await readChange(job)).tree }
    : { commit: look.commit, tree: look.tree }
  return { look, problem: problemIn(look, target), shown }
}

export const lookBeforeAll = async (jobIds: ReadonlyArray<string>) => {
  const most = new Map<string, LandOthers>()
  const shown = new Map<string, LandShown>()
  await Promise.all(
    jobIds.map(async (id) => {
      const job = findJob(id)
      const target = job && landTargetOf(job)
      if (!target) return
      const view = await lookAtMerge(id, target)
      shown.set(id, view.shown)
      const { others } = view.look
      if (others && others.count > (most.get(target)?.count ?? 0)) most.set(target, others)
    })
  )
  return { firsts: [...most].map(([target, others]) => ({ target, others })), shown }
}

export const lookAtNight = async ({ projectId, branch, base }: Night): Promise<MergeView> => {
  const root = useWorkspace.getState().projects.find((project) => project.id === projectId)?.path
  if (root === undefined) throw new Error(t`Its project was removed`)
  const look = await ipc.jobLandLook(root, null, branch, base, null, null)
  return { look, problem: problemIn(look, base), shown: { commit: look.commit, tree: look.tree } }
}

const problemIn = (look: LandLook, target: string): LandProblem | null => {
  if (look.commit === null) return { kind: 'failed', text: t`Its branch is gone.` }
  if (look.target === null) return { kind: 'failed', text: t`The branch ${target} is gone.` }
  const { others } = look
  if (others && !others.isOnBase && !others.canForward) return waitsForOthers(others)
  if (look.conflicts.length > 0) return { kind: 'conflict', files: look.conflicts }
  return blockedBy(look)
}

// What nothing vouches for lands only as it is, and the dialog says so first.
export const landsAsIs = (job: Job) =>
  !isVouched(job, landRulesOf(job)) || job.handIn === null || job.phase.kind === 'stopped'

// What the job itself lacks. Who asked for it and what the owner decided before are said on their own.
const whyNotVouched = (job: Job): NotAlone | null => {
  const why = whyNotAlone(
    { ...job, request: null, textBy: null, isHeldBack: false, bringsOthers: false },
    landRulesOf(job)
  )
  return why === null || why.kind === 'risk' || why.kind === 'inputsChanged' ? null : why
}

export const whyAsIs = (job: Job): NotAlone => whyNotVouched(job) ?? { kind: 'notChecked' }

// A recipe without a check or a review asks for none, and the question still says that there was none.
export const whyUnproven = (job: Job) => {
  const why = whyNotVouched(job)
  return why && notAloneLabel(why)
}

// The jobs one click can merge, and the ones that need a look of their own first.
export const mergeAllPlan = (projectId: string, views: ReadonlyMap<string, JobView> = store().views) => {
  const isGoing = (job: Job) => !landsAsIs(job) && job.landing?.problem?.kind !== 'conflict'
  const ready = readyToLand(projectId, views)
  const going = ready.filter(isGoing)
  return {
    going,
    left: ready
      .filter((job) => !isGoing(job))
      .map((job) => ({
        job,
        why:
          job.landing?.problem?.kind === 'conflict'
            ? landProblemLabel(job.landing.problem, job.landing.target)
            : notAloneLabel(whyAsIs(job))
      })),
    targets: [...new Set(going.map((job) => landTargetOf(job) ?? ''))]
  }
}

export const tryLandingAgain = (jobId: string) => {
  // Without one the rule picks the job again, if it still may.
  changeJob(jobId, (job) => ({
    ...job,
    landing: job.landing?.by === 'owner' ? { ...job.landing, problem: null, rounds: 0, at: Date.now() } : null
  }))
  refresh()
}

// Only those that were looked at and can still land. Whether there was one.
export const landAll = (jobIds: ReadonlyArray<string>, shown: ReadonlyMap<string, LandShown>): boolean => {
  const batch = `all-${Date.now()}`
  const at = Date.now()
  const { views } = store()
  const going = jobIds.flatMap((id) => {
    const job = findJob(id)
    const target = job && landTargetOf(job)
    const seen = shown.get(id)
    const isReady = job && canLand(job, views.get(id)) && !isLanding(job) && !landsAsIs(job)
    return isReady && target && seen ? [{ id, target, shown: seen }] : []
  })
  going.forEach(({ id, ...rest }, index) => beginLanding(id, { by: 'owner', batch, at: at + index, ...rest }))
  refresh()
  return going.length > 0
}

// A no is on the disk before anything else runs.
const saveNo = async () => {
  try {
    await saveFirst()
  } catch (error) {
    console.error('Could not save that a merge is off', error)
  }
  refresh()
}

// Whether it is off. Not once its branch moves.
export const cancelLanding = (jobId: string): boolean => {
  const landing = findJob(jobId)?.landing
  if (!landing || landing.move) return false
  const { batch } = landing
  // Held back, or a rule that is on would merge it right after.
  changeJob(jobId, (job) => ({ ...job, landing: null, isHeldBack: true }))
  if (batch !== null) stopBatch(batch)
  void saveNo()
  return true
}

// Merging one

const stopLanding = (jobId: string, problem: LandProblem) => {
  const job = findJob(jobId)
  if (!job?.landing) return
  const { batch, by, target } = job.landing
  const text = landProblemLabel(problem, target)
  const last = job.timeline.at(-1)
  const isNews = problem.kind !== 'blocked' || last?.kind !== 'landStopped' || last.text !== text
  changeJob(jobId, (current) => {
    const next = {
      ...current,
      landing: current.landing && { ...current.landing, at: Date.now(), move: null, rounds: 0, problem }
    }
    // A rule tries again every minute, and the same answer all night would push out the rest.
    return isNews ? withEvent(next, 'landStopped', Date.now(), text) : next
  })
  if (batch !== null) stopBatch(batch)
  if (by === 'owner') toast.error(text, { description: job.title })
}

const sameFolder = (a: string, b: string) => a.replace(/^\/private\//, '/') === b.replace(/^\/private\//, '/')

const agentIn = (folder: string, exceptIds: ReadonlySet<string> = new Set()) => {
  const { projects, threads } = useWorkspace.getState()
  return threads.find((thread) => {
    if (thread.turnStartedAt === null || exceptIds.has(thread.id) || isReadOnlyJob(thread.id)) return false
    const project = projects.find((candidate) => candidate.id === thread.projectId)
    const at = thread.worktree ? thread.worktree.path : (thread.cwd ?? project?.path)
    return at != null && (sameFolder(at, folder) || at.startsWith(`${folder}/`))
  })
}

const waitsForOthers = ({ name, count, canForward }: LandOthers): LandProblem => ({
  kind: 'blocked',
  obstacle: { kind: 'others', name, count, canForward }
})

const blockedBy = (look: Pick<LandLook, 'checkout' | 'obstacle'>): LandProblem | null => {
  if (look.obstacle) return { kind: 'blocked', obstacle: look.obstacle }
  const agent = look.checkout === null ? undefined : agentIn(look.checkout)
  return agent && look.checkout !== null
    ? { kind: 'blocked', obstacle: { kind: 'agent', folder: look.checkout, title: agent.title } }
    : null
}

// The files are new, so whatever vouched for the old ones counts for nothing: the gate runs again and gives the job
// back to the lane once it lets it through.
const checkAgainThere = (jobId: string, baseCommit: string, isBringing: boolean) =>
  changeJob(jobId, (job) =>
    withEvent(
      {
        ...job,
        baseCommit,
        bringsOthers: job.bringsOthers || isBringing,
        phase: { kind: 'running', at: Math.min(Date.now(), job.handIn?.at ?? Date.now()) },
        change: null,
        check: null,
        review: null,
        tries: { ...job.tries, checks: 0, reads: 0, reviews: 0 },
        endedAt: null
      },
      'tookIn',
      Date.now(),
      job.landing?.target ?? null
    )
  )

const sendConflictBack = (jobId: string, target: string, onto: string, files: ReadonlyArray<string>) => {
  const job = findJob(jobId)
  if (!job || job.threadId === null || !findThread(job.threadId)) return false
  const now = Date.now()
  changeJob(jobId, (current) => {
    const old = outdated(current)
    return withEvent(
      {
        ...current,
        ...old,
        tries: { ...old.tries, merges: old.tries.merges + 1 },
        nextBase: onto,
        phase: { kind: 'running', at: now },
        handInAskedAt: null,
        endedAt: null
      },
      'sentBack',
      now,
      'conflict'
    )
  })
  sendPrompt(job.threadId, { text: conflictPrompt(job, { target, onto, files }), images: [], ...worksForJob(job) })
  return true
}

// By hand: the user read that it conflicts and wants its agent to sort it out. Resolves to why it was not asked.
export const askAgentToMerge = async (jobId: string, wanted?: string): Promise<string | null> => {
  const job = findJob(jobId)
  const root = job && projectOf(job)?.path
  const target = wanted ?? job?.landing?.target
  if (!job || !target || !root || job.work === null) return t`It has no branch of its own.`
  if (landingNow().has(jobId)) return t`It is being merged right now.`
  const problem = job.landing?.problem
  let failed: string | null = null
  try {
    const look = await ipc.jobLandLook(root, null, job.work.branch, target, null, null)
    if (look.target === null) throw new Error(t`The branch ${target} is gone.`)
    const files = problem?.kind === 'conflict' ? problem.files : look.conflicts
    if (!sendConflictBack(jobId, target, look.target, files)) throw new Error(t`Its thread is gone.`)
  } catch (error) {
    failed = errorText(error)
  }
  refresh()
  return failed
}

export const letAgentMerge = async (jobId: string, wanted?: string) => {
  if (landingNow().has(jobId)) return
  const problem = await askAgentToMerge(jobId, wanted)
  if (problem !== null) toast.error(t`Could not ask its agent`, { description: problem })
}

const onConflict = (job: Job, target: string, onto: string, files: Array<string>) => {
  const isFirst = job.tries.merges < MAX_MERGE_FIXES
  if (job.landing?.by === 'rule' && isFirst && sendConflictBack(job.id, target, onto, files)) return
  stopLanding(job.id, { kind: 'conflict', files })
}

const recordMerge = (
  job: Job,
  move: LandMove,
  { target, batch, by }: Pick<JobLanding, 'target' | 'by' | 'batch'>,
  commit: string
) => {
  const { projectId, work } = job
  if (projectId === null || work === null) return
  const known = store().merges[projectId]
  const group = by === 'rule' ? 'rule' : batch
  const entry = { id: job.id, branch: work.branch, commit: move.commit }
  const goesOn =
    known !== undefined &&
    group !== null &&
    known.batch === group &&
    known.target === target &&
    known.commit === move.from
  store().setMerge(projectId, {
    at: Date.now(),
    target,
    batch: group,
    from: goesOn ? known.from : move.from,
    commit,
    jobs: goesOn ? [...known.jobs, entry] : [entry],
    night: null,
    moved: [],
    isUndoing: false,
    // The undo that was asked for takes the whole row out.
    cutOff: goesOn ? known.cutOff : null
  })
}

const finishAsMerged = (job: Job, at: number): Job => ({
  ...job,
  phase: { kind: 'finished', at, how: 'merged' }
})

// `isFound` when the owner merged the branch elsewhere, so there is nothing here to take back.
const finishLanding = async (
  jobId: string,
  move: LandMove,
  { target, by, batch }: Pick<JobLanding, 'target' | 'by' | 'batch'>,
  { isFound = false } = {}
) => {
  const job = findJob(jobId)
  if (!job) return
  const now = Date.now()
  const isOnNight = store().nights.some((night) => night.projectId === job.projectId && night.branch === target)
  changeJob(jobId, (current) => {
    const landed = withEvent({ ...current, landing: null, landed: { ...move, at: now, target } }, 'landed', now, target)
    return isOnNight ? landed : finishAsMerged(landed, now)
  })
  if (isOnNight && job.projectId !== null)
    changeNight(target, job.projectId, (night) => ({ ...night, lastAt: Math.max(night.lastAt, now) }))
  if (!isOnNight) {
    if (!isFound) recordMerge(job, move, { target, by, batch }, move.commit)
    if (job.threadId !== null) settleThread(job.threadId, true)
  }
  await saveFirst()
  if (by === 'owner' && (batch === null || !store().jobs.some((other) => other.landing?.batch === batch)))
    tellMerged(job, target, { canUndo: !isOnNight && !isFound })
}

const tellMerged = ({ projectId, title }: Job, target: string, { canUndo }: { canUndo: boolean }) => {
  const count = projectId === null || !canUndo ? 1 : (store().merges[projectId]?.jobs.length ?? 1)
  const many = plural(count, { one: `# job merged into ${target}`, other: `# jobs merged into ${target}` })
  toast.success(count > 1 ? many : t`Merged into ${target}`, {
    description: count > 1 ? undefined : title,
    ...(projectId !== null && canUndo && { action: { label: t`Undo`, onClick: () => void undoMerge(projectId) } })
  })
}

type Turn = 'again' | 'over'

const isDone = ({ phase }: Pick<Job, 'phase'>) => phase.kind === 'handedIn' || phase.kind === 'stopped'

// The ask this lane works on, and not one that came after a no, a click or another rule for the project. A job that was
// stopped, paused or reopened since is not for merging any more.
const isStill = (jobId: string, { at, by, target }: JobLanding) => {
  const job = findJob(jobId)
  const now = job?.landing
  return job !== undefined && isDone(job) && now?.at === at && now.by === by && now.target === target
}

const isAsShown = (shown: LandShown | null, { commit, tree }: LandShown) =>
  shown === null || (shown.commit === null ? tree !== null && shown.tree === tree : shown.commit === commit)

// On the disk before the branch moves. False when somebody decided otherwise while it was written.
const noteMove = async (jobId: string, landing: JobLanding, move: LandMove) => {
  setLanding(jobId, { move })
  await saveFirst()
  if (isStill(jobId, landing)) return true
  setLanding(jobId, { move: null })
  return false
}

// One round: look, take the target in when it is behind, have the result checked, and move the branch.
const landOnce = async (jobId: string, root: string): Promise<Turn> => {
  const job = findJob(jobId)
  if (!job?.landing || job.work === null || !isDone(job)) return 'over'
  const { landing, work } = job
  const { target } = landing
  const worktree = findThread(job.threadId)?.worktree?.path ?? null
  const stop = (problem: LandProblem): Turn => {
    if (isStill(jobId, landing)) stopLanding(jobId, problem)
    else setLanding(jobId, { move: null })
    return 'over'
  }
  if (landing.rounds >= MAX_LAND_ROUNDS) return stop({ kind: 'keepsMoving' })
  setLanding(jobId, { rounds: landing.rounds + 1 })

  let change: JobChange | null = null
  if (worktree !== null) {
    const tree = new Set([job.threadId ?? ''])
    const other = agentIn(worktree, tree)
    if (other) return stop({ kind: 'blocked', obstacle: { kind: 'agent', folder: worktree, title: other.title } })
    // Commits what is left, so nothing stays behind and nothing unseen lands.
    change = await readChange(job, { settles: true })
    if (change.problem !== null) return stop({ kind: 'failed', text: change.problem })
    if (change.notCommitted !== null) return stop({ kind: 'notCommitted', what: change.notCommitted })
  }

  const look = await ipc.jobLandLook(
    root,
    worktree,
    work.branch,
    target,
    job.baseCommit,
    baseOfNight(target, job.projectId)
  )
  if (!isStill(jobId, landing)) return 'over'
  if (look.commit === null) return stop({ kind: 'failed', text: t`Its branch is gone.` })
  if (look.target === null) return stop({ kind: 'failed', text: t`The branch ${target} is gone.` })
  if (look.isLanded) {
    if (!hasOwnWork(job, look.commit)) return stop({ kind: 'nothing' })
    await finishLanding(jobId, { from: look.commit, commit: look.commit }, landing, { isFound: true })
    return 'over'
  }
  const blocked = blockedBy(look)
  if (blocked) return stop(blocked)
  if (!isAsShown(landing.shown, look)) {
    const seen = change
    if (seen) changeJob(jobId, (current) => ({ ...current, change: seen }))
    return stop({ kind: 'changed' })
  }
  const { others } = look
  if (others) {
    const base = baseOfNight(target, job.projectId)
    if (others.isOnBase && base !== null && job.projectId !== null) {
      const updated = await ipc.jobLandingRefresh(root, job.projectId, target, base)
      if (updated.kind === 'done') return 'again'
      const text = t`${target} could not take in ${base}. Merge the landing branch first.`
      return stop({ kind: 'failed', text })
    }
    if (landing.by !== 'owner' || !others.canForward) return stop(waitsForOthers(others))
    // A step of its own, so that Undo takes back the job and leaves what others made.
    const first = { from: look.target, commit: others.tip, isFirst: true }
    if (!(await noteMove(jobId, landing, first))) return 'over'
    const moved = await ipc.jobLandMove(root, target, first.from, first.commit, null)
    if (moved.kind === 'blocked') return stop({ kind: 'blocked', obstacle: moved.obstacle })
    if (moved.kind === 'left') return stop({ kind: 'left', folder: moved.folder, paths: moved.paths })
    setLanding(jobId, { move: null })
    return 'again'
  }
  setLanding(jobId, { problem: null })
  if (look.conflicts.length > 0) {
    onConflict(job, target, look.target, look.conflicts)
    return 'over'
  }
  if (look.behind > 0) {
    if (worktree === null) return stop({ kind: 'failed', text: t`Its worktree is gone, and ${target} has moved on.` })
    await saveFirst()
    const updated = await ipc.jobLandUpdate(worktree, work.branch, target, look.target)
    if (!isStill(jobId, landing)) return 'over'
    if (updated.kind === 'hookFailed') return stop({ kind: 'hookFailed', text: updated.output })
    if (updated.kind === 'conflict') {
      onConflict(job, target, look.target, updated.files)
      return 'over'
    }
    const { commit, tree } = updated
    setLanding(jobId, { shown: landing.shown && { commit, tree } })
    return 'again'
  }

  const isSame =
    look.isStartCurrent && look.tree === job.change?.tree && (change === null || change.snapshot === look.commit)
  // The same files in another commit, for example after an amend: the check and the review still speak for them.
  if (isSame && change !== null) {
    const now = change
    changeJob(jobId, (current) => ({ ...current, change: now }))
  }
  if (!isSame && !landing.isAsIs) {
    checkAgainThere(jobId, look.target, look.foreign > 0)
    return 'over'
  }
  const isAllowed = landing.by === 'owner' || (await mayLandAlone(job, root, look.target, look.commit))
  if (!isStill(jobId, landing)) return 'over'
  if (!isAllowed) {
    const now = findJob(jobId)
    // The lane would pick it again right away.
    if (now && mayRuleLand(now, landRulesOf(now))) return stop({ kind: 'keepsMoving' })
    changeJob(jobId, (current) => ({ ...current, landing: null }))
    tellOf(jobId)
    return 'over'
  }

  const move = { from: look.target, commit: look.commit }
  if (!(await noteMove(jobId, landing, move))) return 'over'
  const moved = await ipc.jobLandMove(root, target, move.from, move.commit, look.tree)
  if (moved.kind === 'elsewhere') {
    setLanding(jobId, { move: null })
    return 'again'
  }
  if (moved.kind === 'blocked') return stop({ kind: 'blocked', obstacle: moved.obstacle })
  if (moved.kind === 'left') return stop({ kind: 'left', folder: moved.folder, paths: moved.paths })
  await finishLanding(jobId, move, landing)
  return 'over'
}

const hasOwnWork = ({ baseCommit, change }: Job, commit: string) =>
  baseCommit !== null && baseCommit !== commit && (change?.fileCount ?? 0) > 0

const mayLandAlone = async (job: Job, root: string, from: string, commit: string) => {
  const rules = landRulesOf(job)
  if (rules.mode === 'lowRisk') {
    const found = await ipc.jobRisk(root, from, commit)
    changeJob(job.id, (current) => ({ ...current, risk: { commit, found } }))
  }
  const now = findJob(job.id)
  return now?.change?.snapshot === commit && mayRuleLand(now, landRulesOf(now))
}

const land = async (jobId: string) => {
  const job = findJob(jobId)
  const root = job && projectOf(job)?.path
  if (!job || !root) return
  try {
    if (job.landing?.by !== 'owner') {
      const { landing } = job
      const usual = landTargetOf(job) ?? ''
      const rounds = landing?.problem === null && landing.target === usual ? landing.rounds : 0
      // What stood in the way stays on the card until it is gone, or the owner would hear of it anew each minute.
      beginLanding(jobId, { by: 'rule', target: usual, rounds, problem: landing?.problem ?? null })
      const begun = findJob(jobId)?.landing
      const target = await targetOf(job, root)
      if (!begun || !isStill(jobId, begun)) return
      setLanding(jobId, { target })
    }
    refresh()
    while ((await landOnce(jobId, root)) === 'again');
  } catch (error) {
    const now = findJob(jobId)
    if (now?.landing && isDone(now)) stopLanding(jobId, { kind: 'failed', text: errorText(error) })
    else console.error('Could not merge a job', error)
  }
}

// Merging the landing branch

const setFinish = (night: Night, finish: Night['finish']) =>
  changeNight(night.branch, night.projectId, (current) => ({ ...current, finish }))

const findNight = ({ branch, projectId }: Pick<Night, 'branch' | 'projectId'>) =>
  store().nights.find((night) => night.branch === branch && night.projectId === projectId)

export const askToLandNight = (night: Night, { isAsIs, shown }: Yes): boolean => {
  const now = findNight(night)
  if (!now || (now.finish !== null && now.finish.problem === null)) return false
  setFinish(night, { at: Date.now(), isAsIs, shown, move: null, rounds: 0, problem: null })
  refresh()
  return true
}

export const cancelLandNight = (night: Night): boolean => {
  if (findNight(night)?.finish?.move) return false
  setFinish(night, null)
  void saveNo()
  return true
}

// The check failed on the whole branch, and the question says so before it goes on.
export const isNightAsIs = ({ finish }: Pick<Night, 'finish'>) => finish?.problem?.kind === 'checkFailed'

export const nightsWithJobs = (projectId: string, nights: ReadonlyArray<Night>, jobs: ReadonlyArray<Job>) =>
  nights.filter((night) => night.projectId === projectId && jobsOnNight(night, jobs).length > 0)

export const mergingIn = (projectId: string, jobs: ReadonlyArray<Job>) =>
  jobs.find((job) => job.projectId === projectId && job.landing?.problem === null && job.phase.kind !== 'finished')

export const isMergeShown = (record: MergeRecord | undefined, now: number): record is MergeRecord =>
  record !== undefined && (record.cutOff !== null || now - record.at < MERGE_SHOWN_MS)

const nightJobs = (
  { branch, projectId }: Pick<Night, 'branch' | 'projectId'>,
  jobs: ReadonlyArray<Job> = store().jobs
) => jobs.filter((job) => job.projectId === projectId && job.landed?.target === branch)

export const jobsOnNight = (night: Night, jobs: ReadonlyArray<Job>) =>
  nightJobs(night, jobs).filter((job) => job.phase.kind !== 'finished')

// Where work goes once it is done: its thread knows it too, for the count of commits only its branch has.
const rebase = (jobIds: ReadonlyArray<string>, base: string) => {
  for (const id of jobIds) {
    changeJob(id, (job) => ({ ...job, work: job.work && { ...job.work, base } }))
    const thread = findThread(findJob(id)?.threadId ?? null)
    if (thread?.worktree) useWorkspace.getState().updateThread(thread.id, { worktree: { ...thread.worktree, base } })
  }
}

const finishNight = async (night: Night, move: LandMove | null) => {
  const now = Date.now()
  const jobs = nightJobs(night)
  const ids = new Set(jobs.map((job) => job.id))
  const moved = store().jobs.flatMap((job) =>
    job.projectId === night.projectId && job.work?.base === night.branch && !ids.has(job.id) ? [job.id] : []
  )
  rebase(moved, night.base)
  useJobs.setState((state) => ({
    jobs: state.jobs.map((job) =>
      ids.has(job.id) && job.phase.kind !== 'finished'
        ? withEvent(finishAsMerged(job, now), 'landed', now, night.base)
        : job
    ),
    nights: state.nights.filter((other) => other.branch !== night.branch || other.projectId !== night.projectId),
    merges:
      move === null
        ? state.merges
        : {
            ...state.merges,
            [night.projectId]: {
              ...move,
              at: now,
              target: night.base,
              batch: null,
              jobs: jobs.flatMap(({ id, work, landed }) =>
                work && landed ? [{ id, branch: work.branch, commit: landed.commit }] : []
              ),
              night: { ...night, finish: null },
              moved,
              isUndoing: false,
              cutOff: null
            }
          }
  }))
  for (const { threadId } of jobs) if (threadId !== null) settleThread(threadId, true)
  await saveFirst()
  const { projectId, base } = night
  const count = jobs.length
  toast.success(plural(count, { one: `# job merged into ${base}`, other: `# jobs merged into ${base}` }), {
    ...(move !== null && { action: { label: t`Undo`, onClick: () => void undoMerge(projectId) } })
  })
}

const checkNight = async (
  night: Night,
  root: string,
  { commit, tree }: { commit: string; tree: string | null }
): Promise<LandProblem | null> => {
  const check = store().checks[night.projectId]
  if (!check || night.finish?.isAsIs) return null
  const last = nightJobs(night).find((job) => job.landed?.commit === commit)
  if (last?.check?.outcome === 'passed' && last.check.command === check.command && last.check.tree === tree) return null
  const runId = `night-${night.projectId}-${Date.now()}`
  const ran = await ipc.jobCheckRun(runId, root, check.command, check.minutes * 60, {
    commit,
    base: null,
    owner: root,
    isAlone: true
  })
  return ran.outcome === 'passed' ? null : { kind: 'checkFailed', output: ran.output }
}

const landNightOnce = async (known: Night, root: string): Promise<Turn> => {
  const night = findNight(known)
  if (!night?.finish) return 'over'
  const { branch, base, projectId } = night
  const { finish } = night
  const isWanted = () => findNight(night)?.finish?.at === finish.at
  const stop = (problem: LandProblem): Turn => {
    if (!isWanted()) return 'over'
    setFinish(night, { ...finish, move: null, rounds: 0, problem })
    toast.error(landProblemLabel(problem, base))
    return 'over'
  }
  if (finish.rounds >= MAX_LAND_ROUNDS) return stop({ kind: 'keepsMoving' })
  setFinish(night, { ...finish, rounds: finish.rounds + 1 })
  const look = await ipc.jobLandLook(root, null, branch, base, null, null)
  if (!isWanted()) return 'over'
  if (look.commit === null) return stop({ kind: 'failed', text: t`The branch ${branch} is gone.` })
  if (look.target === null) return stop({ kind: 'failed', text: t`The branch ${base} is gone.` })
  if (look.isLanded) {
    // Merged by hand elsewhere: its jobs are done, and there is nothing here to take back.
    if (nightJobs(night).length === 0) return stop({ kind: 'nothing' })
    await finishNight(night, null)
    return 'over'
  }
  const blocked = blockedBy(look)
  if (blocked) return stop(blocked)
  // Also when another job landed there since: it was not in the question.
  if (!isAsShown(finish.shown, look)) return stop({ kind: 'changed' })
  const { others } = look
  if (others) {
    if (!others.canForward) return stop(waitsForOthers(others))
    const rounds = finish.rounds + 1
    const first = { from: look.target, commit: others.tip, isFirst: true }
    setFinish(night, { ...finish, rounds, move: first })
    await saveFirst()
    const moved = await ipc.jobLandMove(root, base, first.from, first.commit, null)
    if (moved.kind === 'blocked') return stop({ kind: 'blocked', obstacle: moved.obstacle })
    if (moved.kind === 'left') return stop({ kind: 'left', folder: moved.folder, paths: moved.paths })
    setFinish(night, { ...finish, rounds, move: null })
    return 'again'
  }
  if (look.conflicts.length > 0) return stop({ kind: 'conflict', files: look.conflicts })
  if (look.behind > 0) {
    await saveFirst()
    const updated = await ipc.jobLandingRefresh(root, projectId, branch, base)
    if (updated.kind === 'conflict') return stop({ kind: 'conflict', files: updated.files })
    if (updated.kind === 'hookFailed') return stop({ kind: 'hookFailed', text: updated.output })
    if (!isWanted()) return 'over'
    const { commit, tree } = updated
    setFinish(night, { ...finish, rounds: finish.rounds + 1, shown: finish.shown && { commit, tree } })
    return 'again'
  }
  const failed = await checkNight(night, root, { commit: look.commit, tree: look.tree })
  if (!isWanted()) return 'over'
  if (failed) return stop(failed)
  const move = { from: look.target, commit: look.commit }
  setFinish(night, { ...finish, rounds: finish.rounds + 1, move })
  await saveFirst()
  const moved = await ipc.jobLandMove(root, base, move.from, move.commit, look.tree)
  if (moved.kind === 'elsewhere') {
    setFinish(night, { ...finish, rounds: finish.rounds + 1 })
    return 'again'
  }
  if (moved.kind === 'blocked') return stop({ kind: 'blocked', obstacle: moved.obstacle })
  if (moved.kind === 'left') return stop({ kind: 'left', folder: moved.folder, paths: moved.paths })
  await finishNight(night, move)
  return 'over'
}

const landNight = async (night: Night, root: string) => {
  try {
    while ((await landNightOnce(night, root)) === 'again');
  } catch (error) {
    const now = findNight(night)
    if (now?.finish) setFinish(now, { ...now.finish, move: null, problem: { kind: 'failed', text: errorText(error) } })
  }
}

// Undo

const unmerge = (record: MergeRecord, projectId: string) => {
  const { jobs, night, target } = record
  const ids = new Set(jobs.map((job) => job.id))
  const now = Date.now()
  useJobs.setState((state) => {
    const { [projectId]: _undone, ...merges } = state.merges
    return {
      merges,
      nights: night
        ? [...state.nights.filter((other) => other.branch !== night.branch || other.projectId !== projectId), night]
        : state.nights,
      jobs: state.jobs.map((job) =>
        ids.has(job.id) && job.phase.kind === 'finished'
          ? withEvent(
              {
                ...job,
                phase: { kind: 'handedIn', at: now },
                landing: null,
                landed: night ? job.landed : null,
                // Otherwise the rule that merged it would do so again right away.
                isHeldBack: true
              },
              'landUndone',
              now,
              target
            )
          : job
      )
    }
  })
  if (night) rebase(record.moved, night.branch)
  for (const job of store().jobs) if (ids.has(job.id) && job.threadId !== null) settleThread(job.threadId, false)
}

const finishUndo = async (record: MergeRecord, projectId: string) => {
  unmerge(record, projectId)
  await saveFirst()
  const { target } = record
  toast(t`${target} is back where it was. The jobs wait in To review.`)
}

// The merge stays, and its Undo with it.
export const leaveMerged = (projectId: string) => {
  const record = store().merges[projectId]
  if (!record) return
  store().setMerge(projectId, { ...record, cutOff: null })
  void saveNo()
}

export const undoMerge = async (projectId: string): Promise<void> => {
  if (lanes.has(projectId) || !store().merges[projectId]) return
  const problem = await takeMergeBack(projectId)
  if (problem !== null) toast.error(t`The merge stays`, { description: problem })
}

// Resolves to why the merge stays.
export const takeMergeBack = async (projectId: string): Promise<string | null> => {
  const known = store().merges[projectId]
  const root = useWorkspace.getState().projects.find((project) => project.id === projectId)?.path
  if (!known || root === undefined) return t`There is nothing to take back any more.`
  if (lanes.has(projectId)) return t`Another merge is under way in this project. Try again in a moment.`
  const record = { ...known, cutOff: null }
  lanes.set(projectId, null)
  const { target, from, commit, jobs } = record
  try {
    store().setMerge(projectId, { ...record, isUndoing: true })
    await saveFirst()
    const look = await ipc.jobLandLook(root, null, target, target, null, null)
    const agent = look.checkout === null ? undefined : agentIn(look.checkout)
    if (agent && look.checkout !== null) {
      store().setMerge(projectId, record)
      const obstacle = { kind: 'agent' as const, folder: look.checkout, title: agent.title }
      return landProblemLabel({ kind: 'blocked', obstacle }, target)
    }
    // An undo that was cut off is put right first, then done from the start.
    const found = await ipc.jobLandRecover(root, target, commit, from)
    const ids = jobs.map((job) => job.id)
    tellPutBack(ids, found)
    if (found.kind === 'blocked' || found.kind === 'left') {
      store().setMerge(projectId, { ...record, isUndoing: false })
      return landProblemLabel(found, target)
    }
    const keep = jobs.map((job): [string, string] => [job.branch, job.commit])
    const undone = await ipc.jobLandUndo(root, target, from, commit, keep)
    switch (undone.kind) {
      case 'done':
        await finishUndo(record, projectId)
        return null
      case 'pushed': {
        const { remote } = undone
        store().setMerge(projectId, null)
        return t`It is on ${remote} already. Taking it back there is up to you.`
      }
      case 'elsewhere':
        store().setMerge(projectId, null)
        return t`${target} has moved on since, so taking the merge out would lose newer work.`
      case 'blocked':
        store().setMerge(projectId, { ...record, isUndoing: false })
        return landProblemLabel({ kind: 'blocked', obstacle: undone.obstacle }, target)
      case 'left': {
        const { folder, paths } = undone
        store().setMerge(projectId, { ...record, isUndoing: false })
        return landProblemLabel({ kind: 'left', folder, paths }, target)
      }
    }
  } catch (error) {
    store().setMerge(projectId, { ...record, isUndoing: false })
    return errorText(error)
  } finally {
    lanes.delete(projectId)
    refresh()
  }
}

// Putting right what was cut off

const tellPutBack = (jobIds: ReadonlyArray<string>, found: LandRecovered) => {
  if ((found.kind !== 'nothing' && found.kind !== 'left') || found.restored.length === 0) return
  const names = found.restored.join(', ')
  for (const id of jobIds) changeJob(id, (job) => withEvent(job, 'filesPutBack', Date.now(), names))
}

const undoneBy = ({ projectId, move, isUndo }: LandTidy) => {
  const record = store().merges[projectId]
  return isUndo && record?.commit === move.from && record.from === move.commit ? record : undefined
}

// Only a merge that still waits for an answer says so; one that is off by now says nothing.
const noteCutOff = (tidy: LandTidy, cutOff: CutOff) => {
  const { projectId, jobId, night } = tidy
  const problem = { kind: 'cutOff' as const, ...cutOff }
  const record = undoneBy(tidy)
  if (record?.cutOff) store().setMerge(projectId, { ...record, cutOff })
  if (jobId !== null && findJob(jobId)?.landing?.problem?.kind === 'cutOff') setLanding(jobId, { problem })
  if (night !== null)
    changeNight(night, projectId, (current) =>
      current.finish?.problem?.kind === 'cutOff' ? { ...current, finish: { ...current.finish, problem } } : current
    )
}

const settleTidy = async (tidy: LandTidy) => {
  const { jobId, night: branch, move, projectId } = tidy
  // The target has what others made, and the merge itself had not begun.
  if (move.isFirst) return
  const record = undoneBy(tidy)
  if (record) {
    await finishUndo(record, projectId)
    return
  }
  const night = branch === null ? undefined : findNight({ branch, projectId })
  const job = jobId === null ? undefined : findJob(jobId)
  if (night) await finishNight(night, move)
  else if (job && job.landed === null && job.phase.kind !== 'finished') await finishLanding(job.id, move, tidy)
}

const tidyUp = async (tidy: LandTidy, root: string) => {
  const { jobId, night: branch, move, target, projectId } = tidy
  const wait = (obstacle: LandBlock | null) => {
    store().setTidies((tidies) => tidies.map((other) => (other === tidy ? { ...tidy, triedAt: Date.now() } : other)))
    noteCutOff(tidy, { obstacle, left: [] })
  }
  const jobIds =
    jobId !== null
      ? [jobId]
      : (undoneBy(tidy)?.jobs ?? nightJobs({ branch: branch ?? '', projectId })).map((job) => job.id)
  try {
    const { checkout } = await ipc.jobLandLook(root, null, target, target, null, null)
    const agent = checkout === null ? undefined : agentIn(checkout)
    if (agent && checkout !== null) {
      wait({ kind: 'agent', folder: checkout, title: agent.title })
      return
    }
    const found = await ipc.jobLandRecover(root, target, move.from, move.commit)
    if (found.kind === 'blocked') {
      wait(found.obstacle)
      return
    }
    tellPutBack(jobIds, found)
    if (found.kind === 'done') await settleTidy(tidy)
    else {
      const left = found.kind === 'left' ? found.paths : []
      noteCutOff(tidy, { obstacle: null, left })
      const cutOff = { obstacle: null, left }
      if (left.length > 0)
        toast.error(
          tidy.isUndo ? undoCutOffLabel(cutOff, target) : landProblemLabel({ kind: 'cutOff', ...cutOff }, target)
        )
    }
    store().setTidies((tidies) => tidies.filter((other) => other !== tidy))
    await saveFirst()
  } catch (error) {
    console.error('Could not put a cut-off merge right', error)
    wait(null)
  }
}

// The lanes

const run = (projectId: string, jobId: string | null, work: () => Promise<void>) => {
  lanes.set(projectId, jobId)
  void work().finally(() => {
    lanes.delete(projectId)
    refresh()
  })
}

// Its agent works again, or the check that had to run again needs the user: the merge that was asked for is off.
// So is one a rule had begun and may not go on with.
const dropLost = ({ jobs, views, now, isPaused }: Pick<LaneWorld, 'now' | 'isPaused' | 'jobs' | 'views'>) => {
  const active = landingNow()
  for (const job of jobs) {
    if (job.landing?.by !== 'rule' || active.has(job.id) || isPaused || !isRuleDue(job, now)) continue
    if (!mayRuleLand(job, landRulesOf(job))) changeJob(job.id, (current) => ({ ...current, landing: null }))
  }
  for (const { id, landing, phase } of jobs) {
    if (!landing || landing.problem !== null || landing.move !== null || active.has(id)) continue
    const isWaiting = phase.kind === 'handedIn' || phase.kind === 'stopped'
    const isChecked = phase.kind === 'running' && views.get(id)?.column === 'implementing'
    if (isWaiting || isChecked) continue
    changeJob(id, (job) => ({ ...job, landing: null }))
    if (landing.batch !== null) stopBatch(landing.batch)
  }
}

export const runLanes = (world: Pick<LaneWorld, 'now' | 'isPaused' | 'jobs' | 'views'>) => {
  dropLost(world)
  const { nights, tidies } = store()
  const { projects } = useWorkspace.getState()
  for (const { id: projectId, path: root } of projects) {
    if (lanes.has(projectId)) continue
    const night = nights.find((other) => other.projectId === projectId && other.finish?.problem === null)
    const job = nextToLand(projectId, { ...world, rulesOf: landRulesOf })
    const tidy = tidies.find((other) => other.projectId === projectId)
    // What was asked for since is looked at only once the files are right, or they would be taken for the owner's.
    const asked = night?.finish ?? (job?.landing?.by === 'owner' ? job.landing : null)
    const isDue = ({ triedAt }: LandTidy) =>
      triedAt === null || world.now - triedAt >= LAND_RETRY_MS || (asked !== null && asked.at > triedAt)
    if (tidy) {
      if (isDue(tidy)) run(projectId, null, () => tidyUp(tidy, root))
      else if (asked === null) continue
    }
    if (lanes.has(projectId)) continue
    if (night) run(projectId, null, () => landNight(night, root))
    else if (job) run(projectId, job.id, () => land(job.id))
  }
}
