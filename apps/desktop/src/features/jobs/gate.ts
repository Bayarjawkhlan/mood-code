import { MAX_CHECK_RUNS, MAX_FIXES, MAX_REVIEW_READS, MAX_REVIEW_TRIES, REVIEW_LIMIT_MS } from './constants'
import { canFix, followKind, hasStage } from './recipes'
import type { CheckRun, Job, JobChange, JobReason, JobTries, Recipe, ReviewRun } from './types'

// What stands between a hand-in and the user's review. The agent's word never opens it: the change comes from Git, the
// check from its exit code and the verdict from another agent.

export type GateFacts = {
  now: number
  recipe: Recipe
  // The command the user confirmed for the project; null when there is none.
  command: string | null
  // Named when the check may not run on these files without the owner's yes.
  checkAsks: string | null
  // The job's last turn, or a sub-thread's, ended then. A result from before it says nothing about the files now.
  since: number
  // The reviewer's thread is gone or its turn is over.
  isReviewerOver: boolean
}

export type Gate =
  | { kind: 'look' }
  | { kind: 'check' }
  | { kind: 'review' }
  | { kind: 'reviewing' }
  | { kind: 'dropReviewer' }
  | { kind: 'sendBack'; why: 'empty' | 'commit' | 'check' | 'review' }
  | { kind: 'stuck'; reason: JobReason }
  | { kind: 'passed' }

const stuck = (reason: JobReason): Gate => ({ kind: 'stuck', reason })

export const NO_TRIES: JobTries = {
  checkFixes: 0,
  reviewFixes: 0,
  empty: 0,
  commits: 0,
  merges: 0,
  checks: 0,
  reads: 0,
  reviews: 0
}

type Result = { at: number; tree: string | null }

const isAbout = (result: Result | null, change: JobChange, since: number) =>
  result !== null && result.at >= since && result.tree === change.tree

export const currentCheck = (job: Pick<Job, 'check' | 'change'>, command: string | null, since: number) =>
  job.check !== null && job.change !== null && isAbout(job.check, job.change, since) && job.check.command === command
    ? job.check
    : null

export const currentReview = (job: Pick<Job, 'review' | 'change'>, since: number) =>
  job.review !== null && job.change !== null && isAbout(job.review, job.change, since) ? job.review : null

const afterCheck = (check: CheckRun, tries: JobTries, mayFix: boolean): Gate | null => {
  if (check.outcome === 'passed') return null
  if (check.outcome === 'onlyThere') return stuck({ kind: 'checkOnlyThere' })
  if (check.outcome === 'broken') return stuck({ kind: 'checkBroken', text: check.output })
  return mayFix && tries.checkFixes < MAX_FIXES
    ? { kind: 'sendBack', why: 'check' }
    : stuck({
        kind: 'checkFailed',
        isTimeout: check.outcome === 'timedOut',
        rounds: tries.checkFixes
      })
}

// What the reviewer found counts, not the word it chose: one serious finding or one open point means changes.
export const hasObjections = ({ findings, checks }: Pick<ReviewRun, 'findings' | 'checks'>) =>
  findings.some((finding) => finding.severity === 'serious') || checks.some((check) => !check.met)

export const objections = ({ findings, checks }: Pick<ReviewRun, 'findings' | 'checks'>) =>
  findings.filter((finding) => finding.severity === 'serious').length + checks.filter((check) => !check.met).length

const afterReview = (review: ReviewRun, { now, isReviewerOver }: GateFacts, tries: JobTries, mayFix: boolean): Gate => {
  switch (review.verdict) {
    case null:
      return isReviewerOver || now - review.at > REVIEW_LIMIT_MS ? { kind: 'dropReviewer' } : { kind: 'reviewing' }
    case 'none':
      return tries.reviews < MAX_REVIEW_TRIES
        ? { kind: 'review' }
        : stuck({ kind: 'reviewFailed', text: review.summary })
    case 'pass':
      return { kind: 'passed' }
    case 'changes':
      return mayFix && tries.reviewFixes < MAX_FIXES
        ? { kind: 'sendBack', why: 'review' }
        : stuck({
            kind: 'reviewChanges',
            count: objections(review),
            rounds: tries.reviewFixes
          })
  }
}

// Said for one state of the files: the next change may be another one.
export const isCheckAllowed = ({ checkYes, change }: Pick<Job, 'checkYes' | 'change'>) =>
  checkYes !== null &&
  change !== null &&
  checkYes.tree === change.tree &&
  // Without Git there is no tree to compare, so the yes holds for this one look at the files.
  (change.tree !== null || checkYes.at === change.at)

type Gated = Pick<Job, 'handIn' | 'change' | 'check' | 'review' | 'tries' | 'report' | 'isReadOnly' | 'wantsReview'>

const saysWhyEmpty = ({ handIn, report }: Gated) =>
  Boolean(handIn?.noChange) || (report !== null && report.at === handIn?.at)

export const gateOf = (job: Gated, facts: GateFacts): Gate => {
  const { command, since } = facts
  const { change, tries } = job
  if (change === null || change.at < since) return { kind: 'look' }
  // It had no way to change anything, whatever recipe the job got since.
  if (job.isReadOnly) return { kind: 'passed' }
  if (change.problem !== null) return stuck({ kind: 'gitFailed', text: change.problem })
  if (change.notCommitted !== null)
    return tries.commits < MAX_FIXES
      ? { kind: 'sendBack', why: 'commit' }
      : stuck({ kind: 'notCommitted', what: change.notCommitted })
  if (change.fileCount === 0 && !saysWhyEmpty(job))
    return tries.empty === 0 ? { kind: 'sendBack', why: 'empty' } : stuck({ kind: 'nothingChanged' })
  // Never the kind on the job: its agent may have named one that skips the review.
  const recipe = followKind(facts.recipe, { kind: change.kind ?? 'code', wantsReview: job.wantsReview })
  const mayFix = canFix(recipe)
  if (hasStage(recipe, 'check') && command !== null) {
    const check = currentCheck(job, command, since)
    if (!check && facts.checkAsks !== null) return stuck({ kind: 'checkAsks', by: facts.checkAsks })
    if (!check) return tries.checks < MAX_CHECK_RUNS ? { kind: 'check' } : stuck({ kind: 'filesKeepChanging' })
    const next = afterCheck(check, tries, mayFix)
    if (next) return next
    // With a reviewer it judges them; without one a check that was turned off would pass for a check.
    if (change.inputs.length > 0 && !hasStage(recipe, 'review'))
      return stuck({ kind: 'inputsChanged', count: change.inputs.length })
  }
  if (!hasStage(recipe, 'review')) return { kind: 'passed' }
  const review = currentReview(job, since)
  if (review && review.verdict !== 'none') return afterReview(review, facts, tries, mayFix)
  if (tries.reads >= MAX_REVIEW_READS && tries.reviews < MAX_REVIEW_TRIES) return stuck({ kind: 'filesKeepChanging' })
  return review ? afterReview(review, facts, tries, mayFix) : { kind: 'review' }
}
