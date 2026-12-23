import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { openThreadById } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { MessageSquareIcon } from 'lucide-react'
import { mainAction } from '../actions'
import { useJobDialogs } from '../dialogs'
import { checkState, reviewState } from '../results'
import { approvePlan, checkAgain } from '../runner'
import type { Job, JobView } from '../types'
import { changeWhen, moveJob } from '../utils'

type DetailActionsProps = { job: Job; view: JobView }

export const DetailActions = ({ job, view }: DetailActionsProps) => {
  const setAsk = useJobDialogs((state) => state.setAsk)
  const hasThread = useWorkspace((state) => state.threads.some((thread) => thread.id === job.threadId))

  const { id: jobId, threadId } = job
  const kind = view.reason?.kind
  const main = mainAction(job, view)
  const isPlanReady = kind === 'planReady'
  // On a card these open this panel, so here the answers themselves are offered.
  const isJudged = ['reviewChanges', 'nothingChanged', 'inputsChanged', 'notCommitted', 'checkOnlyThere'].some(
    (one) => one === kind
  )
  const isHeld =
    hasThread && view.group === 'needsYou' && !view.isOpen && job.handIn !== null && job.phase.kind === 'running'
  const isOutdated = view.group === 'toReview' && (checkState(job) === 'old' || reviewState(job) === 'old')
  const canStart = main === null && !view.isOpen && (view.column === 'pending' || view.column === 'waiting')
  const isQueued = job.phase.kind === 'queued' && !view.isOpen
  const askForChanges = () => setAsk({ kind: 'reopen', jobId })
  return (
    <div className='flex flex-wrap items-center gap-1.5'>
      {isPlanReady ? (
        <>
          <Button size='sm' onClick={() => void approvePlan(jobId)}>
            <Trans>Go ahead</Trans>
          </Button>
          <Button size='sm' variant='outline' onClick={() => setAsk({ kind: 'returnPlan', jobId })}>
            <Trans>Ask for another plan…</Trans>
          </Button>
        </>
      ) : isJudged ? (
        <Button size='sm' onClick={askForChanges}>
          <Trans>Ask for changes…</Trans>
        </Button>
      ) : main ? (
        <Button size='sm' onClick={main.run}>
          {main.label}
        </Button>
      ) : null}
      {isHeld ? (
        <>
          <Button size='sm' variant='outline' onClick={isJudged ? () => checkAgain(jobId) : askForChanges}>
            {isJudged ? <Trans>Check again</Trans> : <Trans>Ask for changes…</Trans>}
          </Button>
          <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'done')}>
            <Trans>Take it as it is</Trans>
          </Button>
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
      {view.group === 'toReview' && hasThread ? (
        <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'implementing')}>
          <Trans>Ask for changes…</Trans>
        </Button>
      ) : null}
      {isOutdated ? (
        <Button size='sm' variant='outline' onClick={() => checkAgain(jobId)}>
          <Trans>Check again</Trans>
        </Button>
      ) : null}
      {view.column === 'pending' ? (
        <Button size='sm' variant='outline' onClick={() => moveJob(jobId, 'waiting')}>
          <Trans>Queue it…</Trans>
        </Button>
      ) : null}
      {isQueued ? (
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
