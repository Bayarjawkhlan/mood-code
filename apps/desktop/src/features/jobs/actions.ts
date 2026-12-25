import { t } from '@lingui/core/macro'
import { openThreadById } from '@/features/threads/utils'
import { useJobDialogs } from './dialogs'
import { canLand } from './land'
import { isLanding, letAgentMerge, tryLandingAgain } from './landing'
import type { Move } from './moves'
import { openJobOnBoard } from './open'
import { checkState, reviewState } from './results'
import { allowCheck, checkAgain } from './runner'
import type { Job, JobView } from './types'
import { finishJob, goOnWithout, moveJob, openJobEditor, startByHand } from './utils'

// Named as in the protocol, where a phone gets them.
export type JobActionKind =
  | 'answer'
  | 'pickProject'
  | 'start'
  | 'queue'
  | 'when'
  | 'unqueue'
  | 'goOnWithout'
  | 'pause'
  | 'stop'
  | 'handIn'
  | 'stopForReview'
  | 'answerPlan'
  | 'allowCheck'
  | 'checkAgain'
  | 'takeAsIs'
  | 'askChanges'
  | 'merge'
  | 'letAgentMerge'
  | 'cancelMerge'
  | 'finish'
  | 'close'
  | 'throwAway'
  | 'ship'
  | 'delete'

// `read` only opens the job, where the answers to it are.
export type JobAction = { kind: JobActionKind | 'read'; label: string; run: () => void }

const finish = (job: Job): JobAction => ({ kind: 'finish', label: t`Finish`, run: () => finishJob(job.id) })

const askToMerge = (jobId: string) => useJobDialogs.getState().setLandAsk({ kind: 'job', jobId })

const isWorthMerging = (job: Job, view: JobView) =>
  canLand(job, view) && !job.change?.isOnBase && job.change?.fileCount !== 0

const isOver = ({ phase }: Job) => phase.kind === 'handedIn' || phase.kind === 'stopped'

// In the lane or waiting for it. Its branch and worktree are Git's until it is merged or the merge is called off.
const isMerging = (job: Job, view: JobView) =>
  isOver(job) && (isLanding(job) || (view.isOpen && view.group === 'toReview' && view.reason?.kind !== 'stopping'))

// The one thing a card offers without opening a menu: what gets this job going again, or done.
export const mainAction = (job: Job, view: JobView): JobAction | null => {
  if (isMerging(job, view)) return null
  const start = (label: string): JobAction => ({ kind: 'start', label, run: () => startByHand(job.id) })
  switch (view.reason?.kind) {
    case 'question':
    case 'approval':
    case 'confirm':
      return {
        kind: 'answer',
        label: t`Answer`,
        run: () => job.threadId !== null && openThreadById(job.threadId)
      }
    case 'failed':
    case 'usageLimit':
    case 'startFailed':
      return start(t`Try again`)
    case 'accountLimit':
      return job.phase.kind === 'queued' ? null : start(t`Try again`)
    case 'overLimit':
    case 'noHandIn':
    case 'interruptedAgain':
      return start(t`Go on`)
    case 'missed':
      return start(t`Start now`)
    case 'threadDeleted':
      return start(t`Start over`)
    case 'noProject':
      return { kind: 'pickProject', label: t`Pick a project`, run: () => openJobEditor(job.id) }
    case 'paused':
    case 'stoppedInThread':
    case 'interrupted':
      return start(t`Resume`)
    case 'heldBack':
      return { kind: 'goOnWithout', label: t`Go on without it`, run: () => goOnWithout(job.id) }
    case 'planReady':
      return { kind: 'answerPlan', label: t`Read the plan`, run: () => openJobOnBoard(job.id) }
    case 'nothingChanged':
    case 'reviewChanges':
    case 'inputsChanged':
    case 'notCommitted':
    case 'checkOnlyThere':
      return { kind: 'read', label: t`Look at it`, run: () => openJobOnBoard(job.id) }
    case 'checkAsks':
      return { kind: 'allowCheck', label: t`Run the check`, run: () => allowCheck(job.id) }
    case 'gitFailed':
    case 'checkFailed':
    case 'checkBroken':
    case 'filesKeepChanging':
      return { kind: 'checkAgain', label: t`Check again`, run: () => checkAgain(job.id) }
    case 'noReviewer':
      return { kind: 'takeAsIs', label: t`Take it unreviewed`, run: () => moveJob(job.id, 'done') }
    case 'reviewFailed':
      return { kind: 'checkAgain', label: t`Review again`, run: () => checkAgain(job.id) }
    case 'handedIn':
      return isWorthMerging(job, view)
        ? { kind: 'merge', label: t`Merge…`, run: () => askToMerge(job.id) }
        : finish(job)
    case 'stopped':
      return finish(job)
    case 'landStopped':
      switch (view.reason.problem.kind) {
        case 'conflict':
          return { kind: 'letAgentMerge', label: t`Let the agent fix it`, run: () => void letAgentMerge(job.id) }
        case 'nothing':
          return finish(job)
        case 'blocked':
          // Trying again would be the rule once more, and this step takes a click.
          return view.reason.problem.obstacle.kind === 'others' && view.reason.problem.obstacle.canForward
            ? { kind: 'merge', label: t`Merge…`, run: () => askToMerge(job.id) }
            : { kind: 'merge', label: t`Try again`, run: () => tryLandingAgain(job.id) }
        case 'cutOff':
        case 'changed':
          return { kind: 'merge', label: t`Merge again…`, run: () => askToMerge(job.id) }
        default:
          return { kind: 'merge', label: t`Try again`, run: () => tryLandingAgain(job.id) }
      }
    default:
      return null
  }
}

const JUDGED: ReadonlySet<string | undefined> = new Set([
  'reviewChanges',
  'nothingChanged',
  'inputsChanged',
  'notCommitted',
  'checkOnlyThere'
])

// What a job allows besides its main action, for its menu, its panel and a phone.
export const jobStanding = (job: Job, view: JobView, hasThread: boolean) => {
  const kind = view.reason?.kind
  const isBeingMerged = isMerging(job, view)
  const isReviewable = view.group === 'toReview' && !view.isOpen && !isBeingMerged
  const isWaiting = !view.isOpen && (view.column === 'pending' || view.column === 'waiting')
  const canMerge = kind === 'handedIn' && isWorthMerging(job, view)
  return {
    isPlanReady: kind === 'planReady',
    isJudged: JUDGED.has(kind),
    isReviewerMissing: kind === 'noReviewer',
    // Handed in, and what the check or the review said waits for the user.
    isHeld:
      hasThread && view.group === 'needsYou' && !view.isOpen && job.handIn !== null && job.phase.kind === 'running',
    isOutdated:
      view.group === 'toReview' && !isBeingMerged && (checkState(job) === 'old' || reviewState(job) === 'old'),
    isBeingMerged,
    isReviewable,
    isWaiting,
    isQueued: job.phase.kind === 'queued' && !view.isOpen,
    isLandStopped: kind === 'landStopped' && !isBeingMerged,
    canPause: view.isOpen && kind !== 'stopping' && !isBeingMerged,
    canMerge,
    canCancelMerge: job.landing !== null && job.landing.move === null && isOver(job),
    canShip: isOver(job) && !view.isOpen && !isBeingMerged && job.change?.tree != null && hasThread,
    // The main action merges, so finishing without that stands beside it.
    canFinishUnmerged:
      !isBeingMerged &&
      (kind === 'landStopped' || (view.group === 'toReview' && isWorthMerging(job, view) && job.landing === null)),
    canThrowAway: isReviewable && hasThread && job.work !== null
  }
}

export const jobActions = (job: Job, view: JobView, hasThread: boolean): Array<JobActionKind> => {
  const is = jobStanding(job, view, hasThread)
  if (is.isBeingMerged) return is.canCancelMerge ? ['cancelMerge'] : []
  const main = mainAction(job, view)?.kind ?? null
  const isAtWork = view.isOpen || view.column === 'implementing'
  const canHandIn = isAtWork && job.handIn === null && hasThread && view.reason?.kind !== 'stopping'
  const offers: Array<[JobActionKind, boolean]> = [
    ['answer', main === 'answer'],
    ['pickProject', main === 'pickProject'],
    ['answerPlan', is.isPlanReady],
    ['allowCheck', main === 'allowCheck'],
    ['goOnWithout', main === 'goOnWithout'],
    ['start', is.isWaiting && (main === null || main === 'start' || main === 'goOnWithout')],
    ['queue', view.column === 'pending'],
    ['when', is.isQueued],
    ['unqueue', view.column === 'waiting' && !view.isOpen],
    ['pause', is.canPause || view.column === 'implementing'],
    ['handIn', canHandIn && view.group !== 'needsYou'],
    ['stopForReview', canHandIn],
    ['stop', isAtWork],
    ['merge', is.canMerge || main === 'merge'],
    ['letAgentMerge', main === 'letAgentMerge'],
    ['cancelMerge', is.canCancelMerge],
    ['askChanges', hasThread && (is.isHeld || is.isJudged || is.isReviewable || is.isLandStopped)],
    ['checkAgain', main === 'checkAgain' || is.isOutdated || (is.isHeld && (is.isJudged || is.isReviewerMissing))],
    ['takeAsIs', is.isHeld || (view.column === 'implementing' && job.handIn !== null && !view.isOpen)],
    ['finish', main === 'finish' || is.canFinishUnmerged || is.isReviewable],
    ['close', is.isWaiting && !is.isHeld],
    ['ship', is.canShip],
    ['throwAway', is.canThrowAway],
    ['delete', !view.isOpen]
  ]
  return offers.flatMap(([kind, isOffered]) => (isOffered ? [kind] : []))
}

// Shown on the column under a carried card, before it is let go.
export const moveHint = (move: Move) => {
  switch (move.kind) {
    case 'none':
      return null
    case 'answerFirst':
      return t`Waits for your answer first`
    case 'queue':
      return t`Queue it`
    case 'start':
      return move.warnings.length > 0 ? t`Start now, asks first` : t`Start now`
    case 'goOn':
      return move.warnings.length > 0 ? t`Go on, asks first` : t`Go on now`
    case 'unqueue':
      return t`Take off the queue`
    case 'pause':
      return t`Pause it, keep its work`
    case 'giveUp':
      return t`Stop it, asks about its work`
    case 'finish':
      return t`Hand in or stop, asks first`
    case 'takeAsIs':
      return t`Take it as it is, to look at`
    case 'close':
      return move.hasWork ? t`Close it, keeps its work` : t`Close without running`
    case 'reopen':
      return t`Ask for changes`
    case 'copy':
      return t`Make a new copy`
  }
}
