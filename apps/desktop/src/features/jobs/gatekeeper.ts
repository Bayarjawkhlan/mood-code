import { t } from '@lingui/core/macro'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { stopTreeAndRequests } from '@/features/orchestration/run-tree'
import { closeSession, sendPrompt } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { JobCheckResult, JobCommitted } from '@/lib/ipc'
import { needsYesToCheck, worksForJob } from './asker'
import { MAX_FIXES } from './constants'
import type { Board, JobStep } from './engine'
import { jobTree } from './engine'
import { editedFiles } from './facts'
import { currentCheck, objections } from './gate'
import type { Verdict } from './hand-in'
import { addHelperThread, dropHelperThreads } from './helpers'
import { isShort, kindOfFiles } from './kinds'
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
  stopBatch,
  threadsNow
} from './now'
import { checkFailedPrompt, emptyPrompt, notCommittedPrompt, reviewPrompt, reviewerPrompt } from './prompts'
import { isAuto } from './recipes'
import { useJobs, withEvent } from './store'
import type { CheckRun, Job, JobChange, NotCommitted, ReviewRun } from './types'

// Does what the gate in gate.ts asks for: reads the change, runs the check, starts the reviewer, sends work back. Every
// result is dropped when the job was handed in anew or stopped while it was being made.

const looking = new Set<string>()

const checking = new Map<string, string>()

const reviewing = new Set<string>()

export const forgetGateWork = () => {
  looking.clear()
  checking.clear()
  reviewing.clear()
}

export const gateWork = () => ({
  looking: new Set(looking),
  checking: new Set(checking.keys())
})

type Place = { folder: string; branch: string | null; base: string | null }

const placeOfWork = (thread: Thread | undefined, job: Pick<Job, 'projectId'>): Place | null => {
  if (thread?.worktree) {
    const { path, branch, base } = thread.worktree
    return path === null ? null : { folder: path, branch, base }
  }
  const folder = thread?.cwd ?? projectOf(job)?.path
  return folder === undefined ? null : { folder, branch: null, base: null }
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
  inputs: [],
  snapshot: null,
  notCommitted: null,
  isOnBase: false,
  kind: null
}

const READ_TRIES = 3

const RETRY_MS = 1500

const again = async <T>(read: () => Promise<T>) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await read()
    } catch (error) {
      // Another Git command may hold the index for a moment.
      if (attempt === READ_TRIES) throw error
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
    }
  }
}

// Null only in a folder without Git. It is read once, before the agent starts where that is possible.
export const pinStart = async (jobId: string) => {
  const job = findJob(jobId)
  const place = job && placeOfWork(findThread(job.threadId), job)
  if (!job || !place) return null
  const { nextBase } = job
  if (nextBase !== null && (await again(() => ipc.jobHolds(place.folder, nextBase)))) {
    changeJob(jobId, (current) => ({ ...current, baseCommit: nextBase, nextBase: null }))
    return nextBase
  }
  if (job.baseCommit !== null) return job.baseCommit
  const start = await again(() => ipc.jobStart(place.folder, place.base, job.threadId))
  if (start === null && job.work !== null) throw new Error(t`Its folder has no Git repository any more.`)
  if (start !== null) changeJob(jobId, (current) => ({ ...current, baseCommit: start }))
  return start
}

const MAX_WHY_CHARS = 6000

const whyNotCommitted = (made: JobCommitted): NotCommitted | null => {
  switch (made.kind) {
    case 'done':
      return null
    case 'hookFailed':
      return { kind: 'hookFailed', text: made.output.slice(-MAX_WHY_CHARS) }
    case 'unfinished':
      return { kind: 'unfinished', text: made.operation }
    case 'otherBranch':
      return { kind: 'otherBranch', text: made.branch ?? '' }
    case 'tooLarge':
      return { kind: 'tooLarge', text: made.paths.join(', ') }
  }
}

// A pass belongs to a commit, so what the agent left is committed before anyone judges it. In the user's own checkout
// nothing is ever committed.
const commitRest = async (job: Job, { folder, branch }: Place, start: string): Promise<NotCommitted | null> => {
  if (branch === null) return null
  if (!needsYesToCheck(job)) return whyNotCommitted(await ipc.jobCommit(folder, branch, job.title))
  const { commit } = await ipc.jobChanges(folder, start, 'live', null)
  return commit === null ? { kind: 'asker', text: '' } : null
}

const isOnBase = async (job: Job, { folder, base }: Place, start: string) =>
  base === null || job.work === null || job.landed !== null
    ? false
    : ipc.jobIsOnBase(folder, base, start).catch(() => false)

// A rule that could not be asked leaves the change to a reviewer.
const riskOf = (job: Job, start: string, commit: string) => {
  const root = projectOf(job)?.path
  return root === undefined ? null : ipc.jobRisk(root, start, commit).catch(() => null)
}

const kindOf = async (job: Job, change: Omit<JobChange, 'kind'>, start: string | null): Promise<JobChange> => {
  if (!isAuto({ id: job.recipe })) return { ...change, kind: null }
  // Without Git a file that a command wrote is seen by nobody, so "nothing changed" cannot be told from work.
  if (start === null) return { ...change, kind: 'code' }
  const mayBeSmall = change.fileCount > 0 && isShort(change) && change.snapshot !== null
  const found = mayBeSmall && change.snapshot !== null ? await riskOf(job, start, change.snapshot) : null
  return { ...change, kind: kindOfFiles(change, { found, hadObjection: job.hadObjection }) }
}

// `settles` commits what is left first. Without it the folder is only looked at.
export const readChange = async (job: Job, { settles = false } = {}): Promise<JobChange> => {
  const at = Date.now()
  // What changes in the project folder meanwhile is the user's.
  if (job.isReadOnly) return { at, ...NOTHING, kind: 'research', problem: null }
  const place = placeOfWork(findThread(job.threadId), job)
  if (!place) return { at, ...NOTHING, problem: t`Its folder is gone.` }
  try {
    const start = await pinStart(job.id)
    if (start === null) {
      // Without Git the only witness is what the agents' edit tools reported.
      const { added, removed, files } = editedFiles(jobTree(threadsNow(), job.threadId), job.startedAt ?? 0)
      const inFolder = files.map((path) => path.replace(`${place.folder}/`, ''))
      return kindOf(
        job,
        { at, ...NOTHING, added, removed, fileCount: files.length, files: inFolder, problem: null },
        null
      )
    }
    const notCommitted = settles ? await again(() => commitRest(job, place, start)) : null
    const reading = !settles ? 'live' : place.branch !== null && notCommitted === null ? 'committed' : 'folder'
    const read = await again(() => ipc.jobChanges(place.folder, start, reading, commandOf(job)))
    const { tree, added, removed, fileCount, files, inputs, snapshot, skipped } = read
    const large = skipped.length > 0 ? { kind: 'tooLarge' as const, text: skipped.slice(0, 20).join(', ') } : null
    const change = {
      at,
      tree,
      added,
      removed,
      fileCount,
      files: files.map((file) => file.path),
      inputs,
      snapshot,
      notCommitted: notCommitted ?? large,
      isOnBase: await isOnBase(job, place, start),
      problem: null
    }
    // What was said about the kind holds for the files it was said about.
    return settles
      ? await kindOf(job, change, start)
      : { ...change, kind: tree === job.change?.tree ? (job.change.kind ?? null) : null }
  } catch (error) {
    return { at, ...NOTHING, problem: errorText(error) }
  }
}

const withKindOfFiles = (job: Job, { kind }: JobChange): Job =>
  kind === null || kind === job.kind || !isAuto({ id: job.recipe }) ? job : { ...job, kind, kindBy: 'files' }

// Tool calls miss what a command wrote, so the count of handed-in work comes from Git.
const withChange = (job: Job, change: JobChange): Job => {
  const { added, removed, fileCount, tree } = change
  return {
    ...job,
    change,
    facts: job.facts && tree !== null ? { ...job.facts, added, removed, files: fileCount } : job.facts
  }
}

const look = async (jobId: string) => {
  const job = findJob(jobId)
  if (!job || looking.has(jobId)) return
  looking.add(jobId)
  try {
    const change = await readChange(job, { settles: true })
    if (isStillAbout(job)) changeJob(jobId, (current) => withKindOfFiles(withChange(current, change), change))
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
  if (change.tree !== job.change?.tree || change.isOnBase !== job.change?.isOnBase)
    changeJob(jobId, (current) => withChange(current, change))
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

const baseOf = ({ base }: Place, start: string | null): [string, string] | null =>
  base === null || start === null ? null : [base, start]

// The files are read again after each result, so a pass never covers what changed while somebody judged them.
const lookOnceMore = (change: JobChange | null) => change && { ...change, at: 0 }

const runCheck = async (jobId: string) => {
  const job = findJob(jobId)
  const place = job && placeOfWork(findThread(job.threadId), job)
  const check = job?.projectId == null ? undefined : useJobs.getState().checks[job.projectId]
  if (!job || !place || !check || checking.has(jobId)) return
  const runId = newId()
  checking.set(jobId, runId)
  const { command, minutes } = check
  const at = Date.now()
  const { change } = job
  changeJob(jobId, (current) => ({
    ...current,
    tries: { ...current.tries, checks: current.tries.checks + 1 }
  }))
  try {
    // Counted before it runs, so a check that takes the app down is not started for ever.
    await save()
    const owner = projectOf(job)?.path
    const commit =
      change?.snapshot != null && owner !== undefined
        ? { commit: change.snapshot, base: baseOf(place, job.baseCommit), owner, isAlone: false }
        : null
    const ran = await ipc.jobCheckRun(runId, place.folder, command, minutes * 60, commit).then(ranOf, broken)
    if (stopped.delete(runId) || ran === null || !isStillAbout(job)) return
    const run: CheckRun = { at, tree: change?.tree ?? null, command, ...ran }
    changeJob(jobId, (current) =>
      withEvent(
        { ...current, check: run, change: lookOnceMore(current.change) },
        run.outcome === 'passed' ? 'checkPassed' : 'checkFailed',
        Date.now(),
        command
      )
    )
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

const closeReview = (threadId: string) => {
  ipc.jobReviewClose(threadId).catch((error: unknown) => console.error('Could not remove a review folder', error))
}

const endReview = (threadId: string) => {
  dropHelperThreads(({ id }) => id === threadId)
  closeReview(threadId)
}

const startReview = async (jobId: string, choice: ModelChoice) => {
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
    // Whatever its agent left running must not see this review start, or write while it goes on.
    await Promise.all(jobTree(threadsNow(), job.threadId).map(({ id }) => closeSession(id)))
    const { baseCommit, change } = job
    const commits: [string, string] | null =
      baseCommit !== null && change?.snapshot != null ? [baseCommit, change.snapshot] : null
    const paths = job.files.filter((file) => !file.isDir).map((file) => file.path)
    const { diff, folder, attached } = await ipc.jobReviewOpen(thread.id, place.folder, commits, paths)
    if (folder !== null) useWorkspace.getState().updateThread(thread.id, { extraDirs: [folder] })
    if (!isStillAbout(job)) return endReview(thread.id)
    changeJob(jobId, (current) => ({
      ...current,
      tries: { ...current.tries, reads: current.tries.reads + 1 },
      review: { ...review, threadId: thread.id, verdict: null, summary: '' }
    }))
    const check = currentCheck(job, commandOf(job), 0)
    sendPrompt(thread.id, {
      text: reviewerPrompt(job, { folder: folder ?? place.folder, diff, attached }, check),
      images: job.images,
      ...worksForJob(job)
    })
  } catch (error) {
    if (threadId !== null) endReview(threadId)
    if (isStillAbout(job)) changeJob(jobId, (current) => failedReview(current, review, errorText(error)))
  } finally {
    reviewing.delete(jobId)
    refresh()
  }
}

export const jobOfReviewer = (threadId: string) =>
  useJobs.getState().jobs.find((job) => job.review?.threadId === threadId && job.review.verdict === null) ?? null

export const takeVerdict = (jobId: string, verdict: Verdict) => {
  const read = findJob(jobId)?.review
  if (read) closeReview(read.threadId)
  changeJob(jobId, (job) =>
    job.review === null
      ? job
      : withEvent(
          {
            ...job,
            review: { ...job.review, ...verdict },
            hadObjection: job.hadObjection || verdict.verdict === 'changes',
            change: lookOnceMore(job.change)
          },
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
  closeReview(review.threadId)
  // At a usage limit the account is held back, so the next try is another one or waits. It costs no try.
  if (thread?.limit)
    changeJob(jobId, (current) => ({
      ...current,
      review: null,
      tries: { ...current.tries, reads: Math.max(0, current.tries.reads - 1) }
    }))
  else changeJob(jobId, (current) => failedReview(current, review, why))
}

const cancelReview = (job: Job) => {
  if (job.review === null) return
  const reader = findThread(job.review.threadId)
  if (reader && reader.turnStartedAt !== null) stopTreeAndRequests(reader.id)
  closeReview(job.review.threadId)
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
  if (why === 'commit' && job.change?.notCommitted) return notCommittedPrompt(job, job.change.notCommitted)
  if (why === 'check' && job.check) return checkFailedPrompt(job, job.check, job.tries.checkFixes + 1)
  if (why === 'review' && job.review) return reviewPrompt(job, job.review, job.tries.reviewFixes + 1)
  return emptyPrompt(job)
}

const sendBack = (jobId: string, why: Why) => {
  const job = findJob(jobId)
  if (!job || !findThread(job.threadId) || job.threadId === null) return
  const now = Date.now()
  const text = backPrompt(job, why)
  if (job.landing?.batch != null) stopBatch(job.landing.batch)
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
          commits: tries.commits + (why === 'commit' ? 1 : 0),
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
