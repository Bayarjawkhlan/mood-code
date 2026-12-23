import { t } from '@lingui/core/macro'
import { openThreadById } from '@/features/threads/utils'
import { useJobDialogs } from './dialogs'
import { canLand } from './land'
import { letAgentMerge, tryLandingAgain } from './landing'
import type { Move } from './moves'
import { openJobOnBoard } from './open'
import { allowCheck, checkAgain } from './runner'
import type { Job, JobView } from './types'
import { finishJob, goOnWithout, moveJob, openJobEditor, startByHand } from './utils'

export type JobAction = { label: string; run: () => void }

const finish = (job: Job) => ({ label: t`Finish`, run: () => finishJob(job.id) })

const askToMerge = (jobId: string) => useJobDialogs.getState().setLandAsk({ kind: 'job', jobId })

export const isWorthMerging = (job: Job, view: JobView) =>
  canLand(job, view) && !job.change?.isOnBase && job.change?.fileCount !== 0

// The one thing a card offers without opening a menu: what gets this job going again, or done.
export const mainAction = (job: Job, view: JobView): JobAction | null => {
  const start = (label: string) => ({ label, run: () => startByHand(job.id) })
  switch (view.reason?.kind) {
    case 'question':
    case 'approval':
    case 'confirm':
      return {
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
      return { label: t`Pick a project`, run: () => openJobEditor(job.id) }
    case 'paused':
    case 'stoppedInThread':
    case 'interrupted':
      return start(t`Resume`)
    case 'heldBack':
      return { label: t`Go on without it`, run: () => goOnWithout(job.id) }
    case 'planReady':
      return { label: t`Read the plan`, run: () => openJobOnBoard(job.id) }
    case 'nothingChanged':
    case 'reviewChanges':
    case 'inputsChanged':
    case 'notCommitted':
    case 'checkOnlyThere':
      return { label: t`Look at it`, run: () => openJobOnBoard(job.id) }
    case 'checkAsks':
      return { label: t`Run the check`, run: () => allowCheck(job.id) }
    case 'gitFailed':
    case 'checkFailed':
    case 'checkBroken':
    case 'filesKeepChanging':
      return { label: t`Check again`, run: () => checkAgain(job.id) }
    case 'noReviewer':
      return { label: t`Take it unreviewed`, run: () => moveJob(job.id, 'done') }
    case 'reviewFailed':
      return { label: t`Review again`, run: () => checkAgain(job.id) }
    case 'handedIn':
      return isWorthMerging(job, view) ? { label: t`Merge…`, run: () => askToMerge(job.id) } : finish(job)
    case 'stopped':
      return finish(job)
    case 'landStopped':
      switch (view.reason.problem.kind) {
        case 'conflict':
          return { label: t`Let the agent fix it`, run: () => void letAgentMerge(job.id) }
        case 'nothing':
          return finish(job)
        case 'blocked':
          // Trying again would be the rule once more, and this step takes a click.
          return view.reason.problem.obstacle.kind === 'others' && view.reason.problem.obstacle.canForward
            ? { label: t`Merge…`, run: () => askToMerge(job.id) }
            : { label: t`Try again`, run: () => tryLandingAgain(job.id) }
        case 'cutOff':
          return { label: t`Merge again…`, run: () => askToMerge(job.id) }
        default:
          return { label: t`Try again`, run: () => tryLandingAgain(job.id) }
      }
    default:
      return null
  }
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
