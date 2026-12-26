import type { JobLook, JobLookAction, JobLookFacts, JobLoss, JobsMergeLook } from '@mood-code/protocol'
import { askerName } from '@/features/bots/caps'
import { jobActions } from '@/features/jobs/actions'
import type { JobAction } from '@/features/jobs/actions'
import { outsiderOf } from '@/features/jobs/asker'
import { canStartAnyway, startWarnings } from '@/features/jobs/engine'
import { lookAgain, readChange } from '@/features/jobs/gatekeeper'
import {
  isNightAsIs,
  jobsOnNight,
  landRulesOf,
  landTargetOf,
  landsAsIs,
  lookAtMerge,
  lookAtNight,
  lookBeforeAll,
  mergeAllPlan,
  whyUnproven
} from '@/features/jobs/landing'
import { findJob, findThread } from '@/features/jobs/now'
import {
  branchTickText,
  canThrowAway,
  deleteQuestion,
  finishQuestion,
  isTheirs,
  lossText,
  mergeAllQuestion,
  mergeNightQuestion,
  mergeQuestion,
  settleQuestion,
  startQuestion,
  stopQuestion,
  takeAsIsQuestion,
  throwAwayQuestion,
  uncommittedText
} from '@/features/jobs/questions'
import type { Question } from '@/features/jobs/questions'
import { isCoveredBy, isReadable, readRemains } from '@/features/jobs/remains'
import type { JobRemains, Remains } from '@/features/jobs/remains'
import { boardNow } from '@/features/jobs/runner'
import { useJobs } from '@/features/jobs/store'
import type { Job, JobChange, LandShown, Night } from '@/features/jobs/types'
import { hidesWork, waitingFor } from '@/features/jobs/utils'
import { newId } from '@/features/workspace/store'
import { JOB_COMMITS_NAMED, JOB_LOOKS_KEPT, JOB_LOOK_KEPT_MS } from './constants'
import { toJobProof } from './job-views'

// What the desktop asks before an action, kept so that the answer to it counts only for what it was about.

type Shown = Question & {
  facts: JobLookFacts
  // Everything the question stands on besides `remains`. Another one is another question.
  key: string
  remains: JobRemains | null
}

type JobShown = Shown & { change: JobChange | null; shown: LandShown | null }

export type Standing = NonNullable<ReturnType<typeof standingOf>>

export const standingOf = (jobId: string) => {
  const job = findJob(jobId)
  if (!job) return null
  const { world, board } = boardNow()
  const view = board.views.get(jobId)
  if (!view) return null
  return { job, view, world, board, actions: jobActions(job, view, findThread(job.threadId) !== undefined) }
}

const NEEDED: Record<JobLookAction, ReadonlyArray<Exclude<JobAction['kind'], 'read'>>> = {
  start: ['start'],
  stop: ['stop'],
  takeAsIs: ['takeAsIs'],
  finish: ['finish'],
  throwAway: ['throwAway'],
  // A conflict offers its agent, and the question about the merge says so.
  merge: ['merge', 'letAgentMerge'],
  delete: ['delete']
}

export const isOffered = ({ actions }: Pick<Standing, 'actions'>, action: JobLookAction) =>
  NEEDED[action].some((kind) => actions.includes(kind))

const knownOf = (remains: Remains) => (isReadable(remains) ? remains : null)

const lossOf = (remains: JobRemains | null): JobLoss | null =>
  remains && {
    branch: remains.branch,
    uncommitted: remains.uncommitted,
    ignored: remains.ignored.count,
    ignoredAtLeast: !remains.ignored.complete,
    commits: remains.only.slice(0, JOB_COMMITS_NAMED),
    commitCount: remains.only.length,
    sharers: remains.sharers
  }

// The files as they are now, also where the board keeps no eye on them.
const changeNow = async (job: Job): Promise<JobChange | null> => {
  await lookAgain(job.id)
  const current = findJob(job.id) ?? job
  if (current.phase.kind === 'handedIn') return current.change
  const live = await readChange(current)
  return live.problem !== null || live.tree === current.change?.tree ? current.change : live
}

const proofOf = (job: Job, change: JobChange | null, commit?: string | null) =>
  toJobProof(job, change, { rules: landRulesOf({ ...job, change }), commit })

const proofKey = ({ check, review }: Job, change: JobChange | null) => [
  change?.tree,
  change?.isOnBase,
  check?.at,
  check?.outcome,
  review?.at,
  review?.verdict
]

const branchText = (remains: JobRemains | null) =>
  canThrowAway(remains) && remains.only.length > 0
    ? `${branchTickText(remains)}. ${lossText(remains, { alsoBranch: true })}`
    : null

const toStart = ({ job, world, board }: Standing): JobShown => {
  const warnings = startWarnings(job, world, board)
  const canStart = canStartAnyway(warnings)
  const asker = outsiderOf(job)
  return {
    ...startQuestion(job, warnings),
    key: JSON.stringify(warnings),
    remains: null,
    change: null,
    shown: null,
    facts: {
      action: 'start',
      canStart,
      canStartAsMine: canStart && isTheirs(warnings),
      askedBy: asker && { name: askerName(asker), access: asker.access, url: asker.url },
      textBy: job.textBy
    }
  }
}

const toStop = async (job: Job): Promise<JobShown> => {
  const found = await readRemains(job)
  const remains = knownOf(found)
  return {
    ...stopQuestion(job, { remains: found, alsoBranch: false }),
    key: '',
    remains,
    change: null,
    shown: null,
    facts: {
      action: 'stop',
      loss: lossOf(remains),
      worktreeText: canThrowAway(remains) ? lossText(remains, { alsoBranch: false }) : null,
      branchText: branchText(remains)
    }
  }
}

const toTakeAsIs = async (job: Job): Promise<JobShown> => {
  const change = await changeNow(job)
  return {
    ...takeAsIsQuestion(job),
    key: JSON.stringify(proofKey(job, change)),
    remains: null,
    change,
    shown: null,
    facts: { action: 'takeAsIs', proof: proofOf(job, change) }
  }
}

const toFinish = async (job: Job): Promise<JobShown> => {
  const change = await changeNow(job)
  const current = findJob(job.id) ?? job
  const isHiding = hidesWork(current)
  const found = isHiding ? await readRemains(current) : null
  const remains = knownOf(found)
  return {
    ...(isHiding ? settleQuestion(current, { remains: found, alsoBranch: false }) : finishQuestion(current)),
    key: JSON.stringify([isHiding, ...proofKey(current, change)]),
    remains,
    change,
    shown: null,
    facts: {
      action: 'finish',
      proof: proofOf(current, change),
      merged: current.landed !== null || current.change?.isOnBase === true,
      loss: lossOf(remains),
      deleteWorkText: branchText(remains)
    }
  }
}

const toThrowAway = async (job: Job): Promise<JobShown> => {
  const found = await readRemains(job)
  const remains = knownOf(found)
  return {
    ...throwAwayQuestion(job, found),
    key: '',
    remains,
    change: null,
    shown: null,
    facts: { action: 'throwAway', loss: lossOf(remains), canThrowAway: canThrowAway(remains) }
  }
}

const toMerge = async (job: Job): Promise<JobShown | string> => {
  const change = await changeNow(job)
  const current = { ...(findJob(job.id) ?? job), change }
  const target = landTargetOf(current)
  if (target === null) return 'This job has no branch of its own to merge.'
  const view = await lookAtMerge(job.id, target)
  const { look, problem, shown } = view
  const isAsIs = landsAsIs(current)
  const { title, lines } = mergeQuestion(current, target, view)
  const uncommitted = uncommittedText(look)
  const all = uncommitted === null ? lines : [{ text: uncommitted, isWarning: false }, ...lines]
  return {
    title,
    lines: all,
    key: JSON.stringify([all, target, look.target, look.commit, shown, isAsIs, ...proofKey(current, change)]),
    remains: null,
    change,
    shown,
    facts: {
      action: 'merge',
      proof: proofOf(current, change, look.commit),
      target,
      targetCommit: look.target,
      asIs: isAsIs,
      canMerge: problem === null,
      canLetAgentMerge: problem?.kind === 'conflict' && findThread(current.threadId) !== undefined,
      commits: Math.max(0, look.ahead - (look.others?.count ?? 0)),
      behind: look.behind,
      uncommitted: look.uncommitted ?? 0,
      conflicts: look.conflicts
    }
  }
}

const toDelete = (job: Job): JobShown => {
  const waiting = waitingFor(job.id).map(({ id, title }) => ({ jobId: id, title }))
  return {
    ...deleteQuestion(job),
    key: JSON.stringify([job.report, job.images.length, waiting.map(({ jobId }) => jobId)]),
    remains: null,
    change: null,
    shown: null,
    facts: { action: 'delete', reportChars: job.report?.chars ?? null, waiting }
  }
}

// Resolves to why there is nothing to ask when the job has moved on.
export const lookAtJob = async (jobId: string, action: JobLookAction): Promise<JobShown | string> => {
  const standing = standingOf(jobId)
  if (!standing) return 'That job is no longer on the board.'
  if (!isOffered(standing, action)) return NOT_NOW
  const { job } = standing
  switch (action) {
    case 'start':
      return toStart(standing)
    case 'stop':
      return toStop(job)
    case 'takeAsIs':
      return toTakeAsIs(job)
    case 'finish':
      return toFinish(job)
    case 'throwAway':
      return toThrowAway(job)
    case 'merge':
      return toMerge(job)
    case 'delete':
      return toDelete(job)
  }
}

export const NOT_NOW = 'The job has moved on, so that is not possible now.'

const isSameBranch = (now: JobRemains, shown: JobRemains) =>
  now.branch === shown.branch && now.only.length === shown.only.length && now.only[0]?.commit === shown.only[0]?.commit

// Whether what is left of the work is still what the user was told. Less of it is fine, more is not.
const holdsNoMore = (now: JobRemains | null, shown: JobRemains | null, { deletes }: { deletes: boolean }) => {
  if (now === null || shown === null) return now === shown
  if (!isSameBranch(now, shown)) return false
  return deletes ? isCoveredBy(now, shown) : now.uncommitted <= shown.uncommitted
}

export const isSameLook = (
  now: Pick<Shown, 'key' | 'remains'>,
  shown: Pick<Shown, 'key' | 'remains'>,
  how: { deletes: boolean }
) => now.key === shown.key && holdsNoMore(now.remains, shown.remains, how)

type Kept<Value> = { about: string; at: number; value: Value }

// The newest looks by id, each good for one subject.
const shelf = <Value>() => {
  const kept = new Map<string, Kept<Value>>()
  return {
    put: (about: string, value: Value) => {
      const id = newId()
      kept.set(id, { about, at: Date.now(), value })
      for (const oldest of kept.keys()) {
        if (kept.size <= JOB_LOOKS_KEPT) break
        kept.delete(oldest)
      }
      return id
    },
    find: (id: string, about: string) => {
      const found = kept.get(id)
      return found?.about === about && Date.now() - found.at <= JOB_LOOK_KEPT_MS ? found.value : null
    }
  }
}

const jobLooks = shelf<JobShown>()
const mergeLooks = shelf<MergeShown>()

const subjectOf = (jobId: string, action: JobLookAction) => `${action}:${jobId}`

const toLines = (lines: Question['lines']) => lines.map(({ text, isWarning }) => ({ text, warn: isWarning }))

export const keepLook = (jobId: string, action: JobLookAction, shown: JobShown): JobLook => ({
  id: jobLooks.put(subjectOf(jobId, action), shown),
  jobId,
  title: shown.title,
  lines: toLines(shown.lines),
  facts: shown.facts
})

export const shownLook = (id: string, jobId: string, action: JobLookAction) =>
  jobLooks.find(id, subjectOf(jobId, action))

// Merging every ready job of a project, or a landing branch

type MergeShown = Omit<JobsMergeLook, 'id' | 'projectId' | 'branch' | 'lines'> &
  Question & {
    key: string
    lands: { kind: 'all'; shown: ReadonlyMap<string, LandShown> } | { kind: 'night'; night: Night; shown: LandShown }
  }

const lookAtAll = async (projectId: string): Promise<MergeShown | string> => {
  await Promise.all(mergeAllPlan(projectId).going.map((job) => lookAgain(job.id)))
  const { firsts, shown } = await lookBeforeAll(mergeAllPlan(projectId).going.map((job) => job.id))
  // Git took a moment, in which jobs can have begun to merge, changed or gone.
  const { going: ready, left, targets } = mergeAllPlan(projectId)
  const going = ready.filter((job) => shown.has(job.id))
  if (going.length === 0) return 'No finished job in this project can be merged with the others.'
  const { title, lines } = mergeAllQuestion({ targets, count: going.length, firsts })
  return {
    title,
    lines,
    key: JSON.stringify([
      lines,
      going.map((job) => [job.id, landTargetOf(job), shown.get(job.id), ...proofKey(job, job.change)])
    ]),
    going: going.map((job) => ({
      jobId: job.id,
      title: job.title,
      commit: job.change?.snapshot ?? null,
      text: whyUnproven(job)
    })),
    left: left.map(({ job, why }) => ({
      jobId: job.id,
      title: job.title,
      commit: job.change?.snapshot ?? null,
      text: why
    })),
    asIs: false,
    canMerge: true,
    lands: { kind: 'all', shown }
  }
}

const waitingBranch = (projectId: string, branch: string) => {
  const { nights, jobs } = useJobs.getState()
  const night = nights.find((candidate) => candidate.projectId === projectId && candidate.branch === branch)
  if (!night) return 'That landing branch is gone.'
  if (night.finish !== null && night.finish.problem === null) return 'That landing branch is being merged already.'
  const going = jobsOnNight(night, jobs)
  return going.length === 0 ? 'No finished job waits on that landing branch.' : { night, going }
}

const lookAtBranch = async (projectId: string, branch: string): Promise<MergeShown | string> => {
  const before = waitingBranch(projectId, branch)
  if (typeof before === 'string') return before
  const view = await lookAtNight(before.night)
  const now = waitingBranch(projectId, branch)
  if (typeof now === 'string') return now
  const { night, going } = now
  const isAsIs = isNightAsIs(night)
  const hasCheck = useJobs.getState().checks[projectId] !== undefined
  const { title, lines } = mergeNightQuestion({ base: night.base, view, isAsIs, hasCheck })
  const named = going.map((job) => ({
    jobId: job.id,
    title: job.title,
    commit: job.landed?.commit ?? null,
    text: whyUnproven(job)
  }))
  return {
    title,
    lines,
    key: JSON.stringify([lines, named, view.look.commit, view.look.target, isAsIs, hasCheck]),
    going: named,
    left: [],
    asIs: isAsIs,
    canMerge: view.problem === null,
    lands: { kind: 'night', night, shown: view.shown }
  }
}

export const lookAtJobsMerge = (projectId: string, branch: string | null) =>
  branch === null ? lookAtAll(projectId) : lookAtBranch(projectId, branch)

const mergeSubject = (projectId: string, branch: string | null) => JSON.stringify([projectId, branch])

export const keepMergeLook = (projectId: string, branch: string | null, shown: MergeShown): JobsMergeLook => {
  const { title, lines, going, left, asIs, canMerge } = shown
  return {
    id: mergeLooks.put(mergeSubject(projectId, branch), shown),
    projectId,
    branch,
    title,
    lines: toLines(lines),
    going,
    left,
    asIs,
    canMerge
  }
}

export const shownMergeLook = (id: string, projectId: string, branch: string | null) =>
  mergeLooks.find(id, mergeSubject(projectId, branch))
