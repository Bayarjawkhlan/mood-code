import { t } from '@lingui/core/macro'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { stopTreeAndRequests } from '@/features/orchestration/run-tree'
import { sendPrompt } from '@/features/threads/utils'
import { newId } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { JobCheckResult } from '@/lib/ipc'
import { worksForJob } from './asker'
import { MAX_FIXES } from './constants'
import type { Board, JobStep } from './engine'
import { jobTree } from './engine'
import { editedFiles } from './facts'
import { currentCheck, objections } from './gate'
import type { Verdict } from './hand-in'
import { addHelperThread, dropHelperThreads } from './helpers'
import {
  changeJob,
  errorText,
  findJob,
  findThread,
  lastErrorOf,
  outdated,
  projectOf,
  refresh,
  save,
  threadsNow
} from './now'
import { checkFailedPrompt, emptyPrompt, reviewPrompt, reviewerPrompt } from './prompts'
import { useJobs, withEvent } from './store'
import type { CheckRun, Job, JobChange, ReviewRun } from './types'

// Does what the gate in gate.ts asks for: reads the change, runs the check, starts the reviewer, sends work back. Every
// result is dropped when the job was handed in anew or stopped while it was being made.

const looking = new Set<string>()

const checking = new Map<string, string>()

const reviewing = new Set<string>()

export const gateWork = () => ({
  looking: new Set(looking),
  checking: new Set(checking.keys())
})

type Place = { folder: string; base: string | null }

export const placeOfWork = (thread: Thread | undefined, job: Pick<Job, 'projectId'>): Place | null => {
  if (thread?.worktree)
    return thread.worktree.path === null ? null : { folder: thread.worktree.path, base: thread.worktree.base }
  const folder = thread?.cwd ?? projectOf(job)?.path
  return folder === undefined ? null : { folder, base: null }
}

const isStillAbout = (job: Job) => {
  const now = findJob(job.id)
  return now?.phase.kind === 'running' && now.handIn !== null && now.handIn.at === job.handIn?.at
}

const commandOf = (job: Pick<Job, 'projectId'>) =>
  job.projectId === null ? null : (useJobs.getState().checks[job.projectId]?.command ?? null)

const NOTHING = {
  tree: null,
  added: 0,
  removed: 0,
  fileCount: 0,
  files: [],
  inputs: []
}

const READ_TRIES = 3

const RETRY_MS = 1500

const readFromGit = async (folder: string, base: string, command: string | null) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await ipc.jobChanges(folder, base, command)
    } catch (error) {
      // Another Git command may hold the index for a moment.
      if (attempt === READ_TRIES) throw error
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
    }
  }
}

export const readChange = async (job: Job): Promise<JobChange> => {
  const at = Date.now()
  const thread = findThread(job.threadId)
  const place = placeOfWork(thread, job)
  if (!place) return { at, ...NOTHING, problem: t`Its folder is gone.` }
  if (place.base === null) {
    // Without Git the only witness is what the agents' edit tools reported.
    const { added, removed, files } = editedFiles(jobTree(threadsNow(), job.threadId), job.startedAt ?? 0)
    const inFolder = files.map((path) => path.replace(`${place.folder}/`, ''))
    return {
      at,
      tree: null,
      added,
      removed,
      fileCount: files.length,
      files: inFolder,
      inputs: [],
      problem: null
    }
  }
  try {
    const { files, ...change } = await readFromGit(place.folder, place.base, commandOf(job))
    return {
      at,
      ...change,
      files: files.map((file) => file.path),
      problem: null
    }
  } catch (error) {
    return { at, ...NOTHING, problem: errorText(error) }
  }
}

// Tool calls miss what a command wrote, so the count of handed-in work comes from Git.
const withChange = (job: Job, change: JobChange): Job => {
  const { added, removed, fileCount, tree } = change
  return {
    ...job,
    change,
    facts: job.facts && tree !== null ? { ...job.facts, added, removed, files: fileCount } : job.facts
  }
}

export const look = async (jobId: string) => {
  const job = findJob(jobId)
  if (!job || looking.has(jobId)) return
  looking.add(jobId)
  try {
    const change = await readChange(job)
    if (isStillAbout(job)) changeJob(jobId, (current) => withChange(current, change))
  } finally {
    looking.delete(jobId)
    refresh()
  }
}

// For work that already waits for the user: whether the files are still the ones the check and the review saw.
export const lookAgain = async (jobId: string) => {
  const job = findJob(jobId)
  if (!job || job.phase.kind !== 'handedIn' || looking.has(jobId)) return
  const change = await readChange(job)
  if (change.problem !== null || findJob(jobId)?.phase !== job.phase) return
  if (change.tree !== job.change?.tree) changeJob(jobId, (current) => withChange(current, change))
}

type Ran = Pick<CheckRun, 'outcome' | 'code' | 'output' | 'durationMs'>

const broken = (error: unknown): Ran => ({
  outcome: 'broken',
  code: null,
  output: errorText(error),
  durationMs: 0
})

const ranOf = ({ outcome, code, output, durationMs }: JobCheckResult): Ran | null =>
  outcome === 'stopped' ? null : { outcome, code, output, durationMs }

export const runCheck = async (jobId: string) => {
  const job = findJob(jobId)
  const place = job && placeOfWork(findThread(job.threadId), job)
  const check = job?.projectId == null ? undefined : useJobs.getState().checks[job.projectId]
  if (!job || !place || !check || checking.has(jobId)) return
  const runId = newId()
  checking.set(jobId, runId)
  const { command, minutes } = check
  const at = Date.now()
  const tries = job.tries.checks + 1
  changeJob(jobId, (current) => ({
    ...current,
    tries: { ...current.tries, checks: tries }
  }))
  try {
    // Counted before it runs, so a check that takes the app down is not started for ever.
    await save()
    const ran = await ipc.jobCheckRun(runId, place.folder, command, minutes * 60).then(ranOf, broken)
    if (stopped.delete(runId) || ran === null || !isStillAbout(job)) return
    const change = await readChange(job)
    if (!isStillAbout(job)) return
    // A pass counts only for the files it ran on. When the check itself writes some, its second run settles it.
    const isSettled = ran.outcome !== 'passed' || tries > 1 || change.tree === job.change?.tree
    const run: CheckRun = {
      at,
      tree: isSettled ? change.tree : (job.change?.tree ?? null),
      command,
      ...ran
    }
    changeJob(jobId, (current) => {
      const next = withChange({ ...current, check: run }, change)
      if (!isSettled) return next
      return withEvent(next, run.outcome === 'passed' ? 'checkPassed' : 'checkFailed', Date.now(), command)
    })
  } finally {
    checking.delete(jobId)
    refresh()
  }
}

const stopped = new Set<string>()

const stopCheck = (jobId: string) => {
  const runId = checking.get(jobId)
  if (runId === undefined) return
  stopped.add(runId)
  ipc.jobCheckStop(runId).catch((error: unknown) => console.error('Could not stop the check', error))
}

const failedReview = (job: Job, base: Omit<ReviewRun, 'verdict' | 'summary'>, why: string): Job =>
  withEvent(
    {
      ...job,
      review: { ...base, verdict: 'none', summary: why },
      tries: { ...job.tries, reviews: job.tries.reviews + 1 }
    },
    'reviewFailed',
    Date.now(),
    why
  )

export const startReview = async (jobId: string, choice: ModelChoice) => {
  const job = findJob(jobId)
  const place = job && placeOfWork(findThread(job.threadId), job)
  if (!job || !place || reviewing.has(jobId)) return
  reviewing.add(jobId)
  const { title } = job
  const by = useProviders.getState().instances.find(({ id }) => id === choice.instanceId)?.displayName ?? ''
  const review = {
    at: Date.now(),
    tree: job.change?.tree ?? null,
    threadId: '',
    instanceId: choice.instanceId,
    by,
    findings: [],
    checks: []
  }
  let threadId: string | null = null
  try {
    dropHelperThreads(({ helper }) => helper.role === 'review' && helper.jobId === jobId)
    const thread = await addHelperThread({
      helper: { role: 'review', jobId },
      title: t`Review: ${title}`,
      choice,
      folder: place.folder
    })
    threadId = thread.id
    const diff = place.base === null ? null : await ipc.jobWriteDiff(thread.id, place.folder, place.base)
    if (!isStillAbout(job)) return dropHelperThreads(({ id }) => id === threadId)
    changeJob(jobId, (current) => ({
      ...current,
      review: { ...review, threadId: thread.id, verdict: null, summary: '' }
    }))
    const check = currentCheck(job, commandOf(job), 0)
    sendPrompt(thread.id, {
      text: reviewerPrompt(job, { folder: place.folder, diff }, check),
      images: job.images,
      ...worksForJob(job)
    })
  } catch (error) {
    dropHelperThreads(({ id }) => id === threadId)
    if (isStillAbout(job)) changeJob(jobId, (current) => failedReview(current, review, errorText(error)))
  } finally {
    reviewing.delete(jobId)
    refresh()
  }
}

export const jobOfReviewer = (threadId: string) =>
  useJobs.getState().jobs.find((job) => job.review?.threadId === threadId && job.review.verdict === null) ?? null

export const takeVerdict = (jobId: string, verdict: Verdict) => {
  changeJob(jobId, (job) =>
    job.review === null
      ? job
      : withEvent(
          // The files are read once more, so a pass never covers what changed while the reviewer read.
          { ...job, review: { ...job.review, ...verdict }, change: null },
          verdict.verdict === 'pass' ? 'reviewPassed' : 'reviewChanges',
          Date.now(),
          verdict.verdict === 'pass' ? job.review.by : String(objections(verdict))
        )
  )
  refresh()
}

const whyNoVerdict = (thread: Thread | undefined) => {
  if (!thread) return t`Its thread was deleted.`
  if (thread.turnStartedAt !== null) return t`It took too long.`
  return (thread.lastTurnStatus === 'failed' ? lastErrorOf(thread) : null) ?? t`It ended without a verdict.`
}

const dropReviewer = (jobId: string) => {
  const job = findJob(jobId)
  if (!job?.review || job.review.verdict !== null) return
  const { review } = job
  const thread = findThread(review.threadId)
  const why = whyNoVerdict(thread)
  if (thread && thread.turnStartedAt !== null) stopTreeAndRequests(thread.id)
  // At a usage limit the account is held back, so the next try is another one or waits. It costs no try.
  if (thread?.limit) changeJob(jobId, (current) => ({ ...current, review: null }))
  else changeJob(jobId, (current) => failedReview(current, review, why))
}

const cancelReview = (job: Job) => {
  if (job.review === null) return
  const reader = findThread(job.review.threadId)
  if (reader && reader.turnStartedAt !== null) stopTreeAndRequests(reader.id)
  changeJob(job.id, (current) => ({ ...current, review: null }))
}

// Nothing may go on checking or reading work that was paused, stopped, sent back or changed since.
export const cancelStale = (jobs: ReadonlyArray<Job>, { gates }: Pick<Board, 'gates'>) => {
  for (const jobId of checking.keys()) if (gates.get(jobId)?.kind !== 'check') stopCheck(jobId)
  for (const job of jobs) {
    if (job.review === null || job.review.verdict !== null) continue
    const gate = gates.get(job.id)?.kind
    if (gate !== 'reviewing' && gate !== 'dropReviewer') cancelReview(job)
  }
}

type Why = Extract<JobStep, { type: 'sendBack' }>['why']

const backPrompt = (job: Job, why: Why) => {
  if (why === 'check' && job.check) return checkFailedPrompt(job, job.check, job.tries.checkFixes + 1)
  if (why === 'review' && job.review) return reviewPrompt(job, job.review, job.tries.reviewFixes + 1)
  return emptyPrompt(job)
}

export const sendBack = (jobId: string, why: Why) => {
  const job = findJob(jobId)
  if (!job || !findThread(job.threadId) || job.threadId === null) return
  const now = Date.now()
  const text = backPrompt(job, why)
  changeJob(jobId, (current) => {
    const { handIn, lastHandIn, tries } = outdated(current)
    return withEvent(
      {
        ...current,
        phase: { kind: 'running', at: now },
        handIn,
        lastHandIn,
        handInAskedAt: null,
        endedAt: null,
        tries: {
          ...tries,
          empty: tries.empty + (why === 'empty' ? 1 : 0),
          checkFixes: Math.min(MAX_FIXES, tries.checkFixes + (why === 'check' ? 1 : 0)),
          reviewFixes: Math.min(MAX_FIXES, tries.reviewFixes + (why === 'review' ? 1 : 0))
        }
      },
      'sentBack',
      now,
      why
    )
  })
  sendPrompt(job.threadId, { text, images: [], ...worksForJob(job) })
}

export const takeGateStep = (
  step: Extract<JobStep, { type: 'look' | 'check' | 'review' | 'dropReviewer' | 'sendBack' }>
) => {
  switch (step.type) {
    case 'look':
      void look(step.jobId)
      return
    case 'check':
      void runCheck(step.jobId)
      return
    case 'review':
      void startReview(step.jobId, step.choice)
      return
    case 'dropReviewer':
      dropReviewer(step.jobId)
      return
    case 'sendBack':
      sendBack(step.jobId, step.why)
  }
}
