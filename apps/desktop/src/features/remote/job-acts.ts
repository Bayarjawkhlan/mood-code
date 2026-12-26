import { MAX_JOB_TEXT_CHARS } from '@mood-code/protocol'
import type { CommandOf, JobAct, JobActionKind, JobLookAction, JobMergeRecord, Outcome } from '@mood-code/protocol'
import { lookAgain } from '@/features/jobs/gatekeeper'
import {
  askAgentToMerge,
  askToLand,
  askToLandNight,
  cancelLandNight,
  cancelLanding,
  isMergeShown,
  landAll,
  leaveMerged,
  takeMergeBack
} from '@/features/jobs/landing'
import { planMove } from '@/features/jobs/moves'
import { changeJob, findJob } from '@/features/jobs/now'
import { requestWithNotes } from '@/features/jobs/review'
import {
  allowCheck,
  approvePlan,
  askForHandIn,
  checkAgain,
  dropBranch,
  dropWork,
  goOnJob,
  pauseJob,
  reopenJob,
  returnPlan,
  startAsMine,
  stopForReview,
  takeOffQueue
} from '@/features/jobs/runner'
import { useJobs } from '@/features/jobs/store'
import type { Job } from '@/features/jobs/types'
import {
  acceptAs,
  closeAs,
  deleteJobAndReport,
  goOnWithout,
  movedOn,
  removeJob,
  takeAs,
  unqueueAs
} from '@/features/jobs/utils'
import type { Moved } from '@/features/jobs/utils'
import { newId } from '@/features/workspace/store'
import { JOB_UNDOS_KEPT, JOB_UNDO_KEPT_MS } from './constants'
import {
  NOT_NOW,
  isOffered,
  isSameLook,
  keepLook,
  keepMergeLook,
  lookAtJob,
  lookAtJobsMerge,
  shownLook,
  shownMergeLook,
  standingOf
} from './job-looks'
import type { Standing } from './job-looks'
import { failure, ok } from './lookup'
import { notesProblem, toReviewNotes } from './review-notes-views'

const noJob = () => failure('notFound', 'That job is no longer on the board.')

const notNow = () => failure('invalidState', NOT_NOW)

const undos = new Map<string, { at: number; undo: () => boolean }>()

export const forgetUndos = () => undos.clear()

export const keepUndo = ({ undo }: Pick<Moved, 'undo'>) => {
  if (undo === null) return null
  const id = newId()
  undos.set(id, { at: Date.now(), undo })
  const [oldest] = undos.keys()
  if (undos.size > JOB_UNDOS_KEPT && oldest !== undefined) undos.delete(oldest)
  return id
}

export const undoMove = (undoId: string): Outcome => {
  const kept = undos.get(undoId)
  undos.delete(undoId)
  const isInTime = kept !== undefined && Date.now() - kept.at <= JOB_UNDO_KEPT_MS
  return isInTime && kept.undo() ? ok({ type: 'undoJobMove' }) : failure('invalidState', movedOn())
}

const done = (undoId: string | null = null) => ok({ type: 'actOnJob', done: true, look: null, undoId })

const moved = (move: Moved | null) => (move === null ? notNow() : done(keepUndo(move)))

// How a start or an answer goes shows on the board, so nobody waits for the agent.
const goesOn = (work: Promise<boolean>) => {
  work.catch((error: unknown) => console.error('A job could not go on for a phone', error))
  return done()
}

export const previewJob = async ({ jobId, action }: CommandOf<'previewJob'>): Promise<Outcome> => {
  const shown = await lookAtJob(jobId, action)
  return typeof shown === 'string'
    ? failure('invalidState', shown)
    : ok({ type: 'previewJob', look: keepLook(jobId, action, shown) })
}

type Confirmed = { shown: Exclude<Awaited<ReturnType<typeof lookAtJob>>, string> }

// Looks once more and goes on only while the answer is still about the same thing. Otherwise the new question goes out.
const confirm = async (
  jobId: string,
  { action, lookId, deletes = false }: { action: JobLookAction; lookId: string | undefined; deletes?: boolean }
): Promise<Confirmed | Outcome> => {
  const now = await lookAtJob(jobId, action)
  if (typeof now === 'string') return failure('invalidState', now)
  const asked = lookId === undefined ? null : shownLook(lookId, jobId, action)
  if (asked && isSameLook(now, asked, { deletes })) return { shown: now }
  if (lookId === undefined && asksNothing(jobId, now)) return { shown: now }
  return ok({ type: 'actOnJob', done: false, look: keepLook(jobId, action, now), undoId: null })
}

const hasImages = (jobId: string) => (findJob(jobId)?.images.length ?? 0) > 0

const asksNothing = (jobId: string, { facts, lines }: Confirmed['shown']) =>
  (facts.action === 'start' && lines.length === 0) ||
  (facts.action === 'delete' && facts.reportChars === null && !hasImages(jobId))

type ActOf<Type extends JobAct['type']> = Extract<JobAct, { type: Type }>

const start = async (jobId: string, act: ActOf<'start' | 'startAsMine'>): Promise<Outcome> => {
  const confirmed = await confirm(jobId, { action: 'start', lookId: act.lookId })
  if ('status' in confirmed) return confirmed
  const { facts } = confirmed.shown
  if (facts.action !== 'start' || !facts.canStart) return failure('invalidState', 'This job cannot start now.')
  if (act.type === 'start') return goesOn(goOnJob(jobId))
  return facts.canStartAsMine
    ? goesOn(startAsMine(jobId))
    : failure('invalidState', 'This job is your own already, or has started for them.')
}

const stop = async (jobId: string, { lookId, loses }: ActOf<'stop'>): Promise<Outcome> => {
  const deletes = loses !== 'nothing'
  if (!deletes && shownLook(lookId, jobId, 'stop')) {
    // The files stay, so what became of them since makes no other question.
    const standing = standingOf(jobId)
    if (!standing || !isOffered(standing, 'stop')) return notNow()
    takeOffQueue(jobId)
    return done()
  }
  const confirmed = await confirm(jobId, { action: 'stop', lookId, deletes })
  if ('status' in confirmed) return confirmed
  const { facts, remains } = confirmed.shown
  const alsoBranch = loses === 'worktreeAndBranch'
  if (facts.action !== 'stop' || !remains || (alsoBranch ? facts.branchText : facts.worktreeText) === null) {
    return failure('invalidState', 'There is nothing of this job to throw away.')
  }
  const problem = await dropWork(jobId, remains, { alsoBranch })
  return problem === null ? done() : failure('invalidState', problem)
}

const takeAsItIs = async (jobId: string, { lookId }: ActOf<'takeAsIs'>): Promise<Outcome> => {
  const confirmed = await confirm(jobId, { action: 'takeAsIs', lookId })
  if ('status' in confirmed) return confirmed
  const job = findJob(jobId)
  if (!job) return noJob()
  const undoId = keepUndo(takeAs(job))
  void lookAgain(jobId)
  return done(undoId)
}

const finish = async (jobId: string, { lookId, deleteWork }: ActOf<'finish'>): Promise<Outcome> => {
  const confirmed = await confirm(jobId, { action: 'finish', lookId, deletes: deleteWork })
  if ('status' in confirmed) return confirmed
  if (!deleteWork) return moved(acceptAs(jobId))
  const { facts, remains } = confirmed.shown
  if (facts.action !== 'finish' || facts.deleteWorkText === null || !remains) {
    return failure('invalidState', 'There is nothing of this job to throw away.')
  }
  const problem = await dropBranch(jobId, remains)
  return problem === null ? moved(acceptAs(jobId)) : failure('invalidState', problem)
}

const throwAway = async (jobId: string, { lookId }: ActOf<'throwAway'>): Promise<Outcome> => {
  const confirmed = await confirm(jobId, { action: 'throwAway', lookId, deletes: true })
  if ('status' in confirmed) return confirmed
  const { facts, remains } = confirmed.shown
  if (facts.action !== 'throwAway' || !facts.canThrowAway || !remains) {
    return failure('invalidState', 'There is nothing of this job to throw away.')
  }
  const problem = await dropBranch(jobId, remains)
  return problem === null ? moved(closeAs(jobId, 'notNeeded', { canUndo: false })) : failure('invalidState', problem)
}

const merge = async (jobId: string, act: ActOf<'merge' | 'letAgentMerge'>): Promise<Outcome> => {
  const confirmed = await confirm(jobId, { action: 'merge', lookId: act.lookId })
  if ('status' in confirmed) return confirmed
  const { facts, change, shown } = confirmed.shown
  if (facts.action !== 'merge' || shown === null) return notNow()
  if (act.type === 'letAgentMerge') {
    if (!facts.canLetAgentMerge) return failure('invalidState', 'There is no conflict for its agent to solve.')
    const problem = await askAgentToMerge(jobId, facts.target)
    return problem === null ? done() : failure('invalidState', problem)
  }
  if (act.commit !== facts.proof.commit || act.target !== facts.target || act.asIs !== facts.asIs) {
    return failure('badRequest', 'That is not what the question was about.')
  }
  if (!facts.canMerge) return failure('invalidState', 'This job cannot be merged now.')
  if (facts.asIs) changeJob(jobId, (job) => (job.change === change ? job : { ...job, change }))
  return askToLand(jobId, { isAsIs: facts.asIs, shown }) ? done() : notNow()
}

const remove = async (jobId: string, { lookId }: ActOf<'delete'>): Promise<Outcome> => {
  const confirmed = await confirm(jobId, { action: 'delete', lookId })
  if ('status' in confirmed) return confirmed
  const job = findJob(jobId)
  if (!job) return noJob()
  // Images are too large to be kept for an undo, so the question said that they go for good.
  if (job.report === null && job.images.length === 0) return moved(removeJob(job))
  if (job.report === null) removeJob(job)
  else deleteJobAndReport(jobId)
  return done()
}

const answerPlan = ({ job }: Standing, { at, approve, text = '' }: ActOf<'answerPlan'>): Outcome => {
  if (job.plan?.at !== at) return failure('invalidState', 'There is another plan by now. Read it first.')
  if (approve) return goesOn(approvePlan(job.id))
  if (text.trim() === '') return failure('badRequest', 'Say what the plan should change.')
  if (text.length > MAX_JOB_TEXT_CHARS) return failure('badRequest', 'That text is too long.')
  return goesOn(returnPlan(job.id, text))
}

const askChanges = ({ job }: Standing, { text = '', notes = [] }: ActOf<'askChanges'>): Outcome => {
  if (text.trim() === '' && notes.length === 0) return failure('badRequest', 'Say what should change.')
  if (text.length > MAX_JOB_TEXT_CHARS) return failure('badRequest', 'That text is too long.')
  const problem = notes.length === 0 ? null : notesProblem(notes)
  if (problem !== null) return failure('badRequest', problem)
  return goesOn(reopenJob(job.id, requestWithNotes(text, toReviewNotes(notes))))
}

type PlainAct = Exclude<
  JobAct,
  {
    type: 'start' | 'startAsMine' | 'stop' | 'takeAsIs' | 'finish' | 'throwAway' | 'merge' | 'letAgentMerge' | 'delete'
  }
>

const told = (change: (jobId: string) => void, jobId: string) => {
  change(jobId)
  return done()
}

// Without Git there is no tree, and only the time says which look at the files the yes is about.
const isAsked = ({ change }: Job, { tree, at }: ActOf<'allowCheck'>) =>
  change !== null && change.tree === tree && (tree !== null || change.at === at)

const runPlain = (standing: Standing, act: PlainAct): Outcome => {
  const { job, world, board } = standing
  const needed: JobActionKind = act.type
  if (!standing.actions.includes(needed)) return notNow()
  switch (act.type) {
    case 'unqueue': {
      const move = planMove(job, 'pending', { world, board })
      return move.kind === 'unqueue' ? moved(unqueueAs(job, move.keepsWork)) : notNow()
    }
    case 'goOnWithout':
      return told(goOnWithout, job.id)
    case 'pause':
      return told(pauseJob, job.id)
    case 'handIn':
      return told(askForHandIn, job.id)
    case 'stopForReview':
      return told(stopForReview, job.id)
    case 'answerPlan':
      return answerPlan(standing, act)
    case 'allowCheck':
      return isAsked(job, act)
        ? told(allowCheck, job.id)
        : failure('invalidState', 'Its files changed since you looked. Read the change again.')
    case 'checkAgain':
      return told(checkAgain, job.id)
    case 'askChanges':
      return askChanges(standing, act)
    case 'cancelMerge':
      return cancelLanding(job.id) ? done() : failure('invalidState', 'It is too late to call off this merge.')
    case 'close':
      return moved(closeAs(job.id, act.how))
  }
}

export const actOnJob = async ({ jobId, act }: CommandOf<'actOnJob'>): Promise<Outcome> => {
  const standing = standingOf(jobId)
  if (!standing) return noJob()
  switch (act.type) {
    case 'start':
    case 'startAsMine':
      return start(jobId, act)
    case 'stop':
      return stop(jobId, act)
    case 'takeAsIs':
      return takeAsItIs(jobId, act)
    case 'finish':
      return finish(jobId, act)
    case 'throwAway':
      return throwAway(jobId, act)
    case 'merge':
    case 'letAgentMerge':
      return merge(jobId, act)
    case 'delete':
      return remove(jobId, act)
    default:
      return runPlain(standing, act)
  }
}

// Several at once

const branchOf = ({ branch }: { branch?: string }) => branch ?? null

const previewMerge = async (command: CommandOf<'previewJobsMerge'>): Promise<Outcome> => {
  const branch = branchOf(command)
  const shown = await lookAtJobsMerge(command.projectId, branch)
  return typeof shown === 'string'
    ? failure('invalidState', shown)
    : ok({ type: 'previewJobsMerge', look: keepMergeLook(command.projectId, branch, shown) })
}

const mergeJobs = async (command: CommandOf<'mergeJobs'>): Promise<Outcome> => {
  const { projectId, lookId } = command
  const branch = branchOf(command)
  const now = await lookAtJobsMerge(projectId, branch)
  if (typeof now === 'string') return failure('invalidState', now)
  if (shownMergeLook(lookId, projectId, branch)?.key !== now.key) {
    return ok({ type: 'mergeJobs', done: false, look: keepMergeLook(projectId, branch, now) })
  }
  if (!now.canMerge) return failure('invalidState', 'This branch cannot be merged now.')
  const { lands } = now
  const isBegun =
    lands.kind === 'night'
      ? askToLandNight(lands.night, { isAsIs: now.asIs, shown: lands.shown })
      : landAll(
          now.going.map(({ jobId }) => jobId),
          lands.shown
        )
  return isBegun
    ? ok({ type: 'mergeJobs', done: true, look: null })
    : failure('invalidState', 'These jobs have moved on. Look again, then merge.')
}

const cancelBranch = ({ projectId, branch }: CommandOf<'cancelJobsMerge'>): Outcome => {
  const night = useJobs
    .getState()
    .nights.find((candidate) => candidate.projectId === projectId && candidate.branch === branch)
  if (!night?.finish) return failure('invalidState', 'That branch is not being merged.')
  return cancelLandNight(night)
    ? ok({ type: 'cancelJobsMerge' })
    : failure('invalidState', 'It is too late to call off this merge.')
}

const isLastMerge = (projectId: string, commit: JobMergeRecord['commit']) => {
  const record = useJobs.getState().merges[projectId]
  return isMergeShown(record, Date.now()) && record.commit === commit && !record.isUndoing
}

type MergesCommand = CommandOf<'previewJobsMerge' | 'mergeJobs' | 'cancelJobsMerge' | 'undoJobsMerge' | 'keepJobsMerge'>

export const handleMergesCommand = async (command: MergesCommand): Promise<Outcome> => {
  switch (command.type) {
    case 'previewJobsMerge':
      return previewMerge(command)
    case 'mergeJobs':
      return mergeJobs(command)
    case 'cancelJobsMerge':
      return cancelBranch(command)
    case 'undoJobsMerge':
    case 'keepJobsMerge': {
      const { projectId, commit } = command
      if (!isLastMerge(projectId, commit)) return failure('invalidState', 'That is not the last merge any more.')
      if (command.type === 'keepJobsMerge') {
        leaveMerged(projectId)
        return ok({ type: 'keepJobsMerge' })
      }
      const problem = await takeMergeBack(projectId)
      return problem === null ? ok({ type: 'undoJobsMerge' }) : failure('invalidState', problem)
    }
  }
}
