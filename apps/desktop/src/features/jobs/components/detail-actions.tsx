import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { openThreadById } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { MessageSquareIcon } from 'lucide-react'
import { jobStanding, mainAction } from '../actions'
import { useJobDialogs } from '../dialogs'
import { cancelLanding } from '../landing'
import { approvePlan, checkAgain } from '../runner'
import type { Job, JobView } from '../types'
import { changeWhen, finishJob, moveJob } from '../utils'
import { ShipMenu } from './ship-menu'

type DetailActionsProps = { job: Job; view: JobView }

export const DetailActions = ({ job, view }: DetailActionsProps) => {
  const setAsk = useJobDialogs((state) => state.setAsk)
  const hasThread = useWorkspace((state) => state.threads.some((thread) => thread.id === job.threadId))

  const { id: jobId, threadId } = job
  const main = mainAction(job, view)
  const is = jobStanding(job, view, hasThread)
  const canCheckAgain = is.isJudged || is.isReviewerMissing
  const canStart = main === null && is.isWaiting
  const askForChanges = () => setAsk({ kind: 'reopen', jobId })
  return (
    <div className='flex flex-wrap items-center gap-1.5'>
      {/* On a card these open this panel, so here the answers themselves are offered. */}
      {is.isPlanReady ? (
        <>
          <Button size='sm' onClick={() => void approvePlan(jobId)}>
            <Trans>Go ahead</Trans>
          </Button>
          <Button size='sm' variant='outline' onClick={() => setAsk({ kind: 'returnPlan', jobId })}>
            <Trans>Ask for another plan…</Trans>
          </Button>
        </>
      ) : is.isJudged ? (
        <Button size='sm' onClick={askForChanges}>
          <Trans>Ask for changes…</Trans>
        </Button>
      ) : main ? (
        <Button size='sm' onClick={main.run}>
          {main.label}
        </Button>
      ) : null}
      {is.isHeld ? (
        <>
          <Button size='sm' variant='outline' onClick={canCheckAgain ? () => checkAgain(jobId) : askForChanges}>
            {canCheckAgain ? <Trans>Check again</Trans> : <Trans>Ask for changes…</Trans>}
          </Button>
          {is.isReviewerMissing ? null : (
            <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'done')}>
              <Trans>Take it as it is</Trans>
            </Button>
          )}
        </>
      ) : null}
      {canStart ? (
        <Button size='sm' onClick={() => moveJob(jobId, 'implementing')}>
          <Trans>Start now</Trans>
        </Button>
      ) : null}
      {view.column === 'implementing' ? (
        <>
          <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'waiting')}>
            <Trans>Pause</Trans>
          </Button>
          <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'done')}>
            {job.handIn === null ? <Trans>Hand in…</Trans> : <Trans>Take it as it is</Trans>}
          </Button>
        </>
      ) : null}
      {view.group === 'toReview' && hasThread && !is.isBeingMerged ? (
        <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'implementing')}>
          <Trans>Ask for changes…</Trans>
        </Button>
      ) : null}
      {is.isLandStopped && hasThread ? (
        <Button size='sm' variant='outline' onClick={askForChanges}>
          <Trans>Ask for changes…</Trans>
        </Button>
      ) : null}
      {is.canFinishUnmerged ? (
        <Button size='sm' variant='outline' onClick={() => finishJob(jobId)}>
          <Trans>Finish…</Trans>
        </Button>
      ) : null}
      {is.canCancelMerge ? (
        <Button size='sm' variant='outline' onClick={() => cancelLanding(jobId)}>
          <Trans>Do not merge</Trans>
        </Button>
      ) : null}
      {is.canShip ? <ShipMenu job={job} /> : null}
      {is.isOutdated ? (
        <Button size='sm' variant='outline' onClick={() => checkAgain(jobId)}>
          <Trans>Check again</Trans>
        </Button>
      ) : null}
      {view.column === 'pending' ? (
        <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'waiting')}>
          <Trans>Queue it…</Trans>
        </Button>
      ) : null}
      {is.isQueued ? (
        <Button size='sm' variant='outline' onClick={() => changeWhen(jobId)}>
          <Trans>When…</Trans>
        </Button>
      ) : null}
      {hasThread && threadId !== null ? (
        <Button size='sm' variant='outline' onClick={() => openThreadById(threadId)}>
          <MessageSquareIcon />
          <Trans>Open its thread</Trans>
        </Button>
      ) : null}
    </div>
  )
}
