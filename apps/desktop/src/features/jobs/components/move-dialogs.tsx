import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useWorkspace } from '@/features/workspace/store'
import { ignoredLabel } from '@/features/worktrees/utils'
import { focusCard } from '../board-dom'
import { useJobDialogs } from '../dialogs'
import type { JobAsk } from '../dialogs'
import { useTextDraft } from '../drafts'
import { canStartAnyway } from '../engine'
import { warningLabel } from '../labels'
import { readRemains } from '../remains'
import type { JobRemains } from '../remains'
import {
  askForHandIn,
  goOnJob,
  reopenJob,
  returnPlan,
  startAsMine,
  stopForReview,
  takeOffQueue,
  throwAwayWork
} from '../runner'
import { useJobs } from '../store'
import type { Job } from '../types'
import { closeJob } from '../utils'

type MoveAsk = Exclude<JobAsk, { kind: 'queue' }>

export const MoveDialogs = () => {
  const ask = useJobDialogs((state) => (state.ask && state.ask.kind !== 'queue' ? state.ask : null))
  const setAsk = useJobDialogs((state) => state.setAsk)
  const job = useJobs((state) => state.jobs.find((candidate) => candidate.id === ask?.jobId))

  // Radix plays the closing animation with the last content, which is gone from the store by then.
  const [shown, setShown] = useState<{ ask: MoveAsk; job: Job } | null>(null)
  if (ask && job && (shown?.ask !== ask || shown.job !== job)) setShown({ ask, job })

  const close = () => setAsk(null)

  return (
    <AlertDialog open={ask !== null && job !== undefined} onOpenChange={(open) => (open ? null : close())}>
      <AlertDialogContent
        className='data-[size=default]:sm:max-w-lg'
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (shown) focusCard(shown.job.id)
        }}
      >
        {shown ? <MoveQuestion key={shown.ask.kind + shown.job.id} {...shown} onClose={close} /> : null}
      </AlertDialogContent>
    </AlertDialog>
  )
}

type QuestionProps = { job: Job; onClose: () => void }

const MoveQuestion = ({ ask, ...props }: QuestionProps & { ask: MoveAsk }) => {
  switch (ask.kind) {
    case 'start':
      return <StartQuestion {...props} warnings={ask.warnings} />
    case 'giveUp':
      return <GiveUpQuestion {...props} />
    case 'finish':
      return <FinishQuestion {...props} />
    case 'close':
      return <CloseQuestion {...props} />
    case 'reopen':
      return <ReopenQuestion {...props} />
    case 'returnPlan':
      return <ReturnPlanQuestion {...props} />
  }
}

type FrameProps = { title: ReactNode; description: ReactNode; children?: ReactNode; actions: ReactNode }

const Frame = ({ title, description, children, actions }: FrameProps) => (
  <>
    <AlertDialogHeader>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription asChild>
        <div className='flex flex-col gap-2'>{description}</div>
      </AlertDialogDescription>
    </AlertDialogHeader>
    {children}
    <AlertDialogFooter className='flex-wrap'>{actions}</AlertDialogFooter>
  </>
)

const Cancel = () => (
  <AlertDialogCancel>
    <Trans>Cancel</Trans>
  </AlertDialogCancel>
)

type StartProps = QuestionProps & { warnings: Extract<MoveAsk, { kind: 'start' }>['warnings'] }

const StartQuestion = ({ job, warnings, onClose }: StartProps) => {
  const { title } = job
  const canStart = canStartAnyway(warnings)
  const asker = warnings.find((warning) => warning.kind === 'asker')
  const name = asker?.name ?? ''

  const handleStart = () => {
    onClose()
    void goOnJob(job.id)
  }

  const handleStartAsMine = () => {
    onClose()
    void startAsMine(job.id)
  }

  return (
    <Frame
      title={
        canStart ? (
          asker && warnings.length === 1 ? (
            <Trans>Start “{title}”?</Trans>
          ) : (
            <Trans>Start “{title}” anyway?</Trans>
          )
        ) : (
          <Trans>“{title}” cannot start now</Trans>
        )
      }
      description={warnings.map((warning) => (
        <p key={warning.kind}>{warningLabel(warning)}</p>
      ))}
      actions={
        <>
          <Cancel />
          {canStart && asker ? (
            <Button variant='outline' onClick={handleStartAsMine}>
              <Trans>Start as my own</Trans>
            </Button>
          ) : null}
          {canStart ? (
            <Button autoFocus onClick={handleStart}>
              {asker ? <Trans>Start for {name}</Trans> : <Trans>Start anyway</Trans>}
            </Button>
          ) : null}
        </>
      }
    />
  )
}

// Undefined until Git has answered, null when the job has no worktree of its own.
const useRemains = (job: Job) => {
  const [remains, setRemains] = useState<JobRemains | null | undefined>(undefined)

  useEffect(() => {
    let isCurrent = true
    void readRemains(job).then((next) => {
      if (isCurrent) setRemains(next)
    })
    return () => {
      isCurrent = false
    }
    // Read once, when the question opens: the job changes with every reply its agent streams.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [job.id])

  return remains
}

const RemainsLine = ({ remains }: { remains: JobRemains }) => {
  const { branch, uncommitted, commits } = remains
  return (
    <p>
      {uncommitted === 0 ? (
        <Trans>Its worktree has no uncommitted files.</Trans>
      ) : (
        <Plural
          value={uncommitted}
          one='Its worktree has # uncommitted file.'
          other='Its worktree has # uncommitted files.'
        />
      )}{' '}
      {commits ? (
        <Plural
          value={commits}
          one={`# commit is only on the branch ${branch}.`}
          other={`# commits are only on the branch ${branch}.`}
        />
      ) : null}
    </p>
  )
}

const GiveUpQuestion = ({ job, onClose }: QuestionProps) => {
  const remains = useRemains(job)
  const { title } = job
  const uncommitted = remains?.uncommitted ?? 0
  const ignored = remains ? ignoredLabel(remains.ignored) : null
  const sharer = remains?.sharers[0]

  const handleKeep = () => {
    onClose()
    takeOffQueue(job.id)
  }

  const handleThrowAway = () => {
    onClose()
    if (remains) void throwAwayWork(job.id, remains)
  }

  return (
    <Frame
      title={<Trans>Stop “{title}”?</Trans>}
      description={
        <>
          <p>
            <Trans>Its agent and its sub-threads stop, and the job goes back to Pending.</Trans>
          </p>
          {remains === undefined ? (
            <p>
              <Trans>Reading what is in its worktree…</Trans>
            </p>
          ) : remains === null ? (
            <p>
              <Trans>It has no worktree of its own, so what it changed stays in the folder.</Trans>
            </p>
          ) : (
            <>
              <RemainsLine remains={remains} />
              {ignored === null ? null : (
                <p className='text-warn'>
                  <Trans>{ignored}. Files git ignores are on no branch.</Trans>
                </p>
              )}
              <p>
                {sharer !== undefined ? (
                  <Trans>“{sharer}” works in the same worktree, so its files stay.</Trans>
                ) : uncommitted === 0 ? (
                  <Trans>Throwing the work away deletes the worktree. Commits stay on their branch.</Trans>
                ) : (
                  <Plural
                    value={uncommitted}
                    one='Throwing the work away deletes the worktree and that file for good. Commits stay on their branch.'
                    other='Throwing the work away deletes the worktree and those # files for good. Commits stay on their branch.'
                  />
                )}
              </p>
            </>
          )}
        </>
      }
      actions={
        <>
          <Cancel />
          {remains && sharer === undefined ? (
            <Button variant='destructive' onClick={handleThrowAway}>
              <Trans>Stop and throw away</Trans>
            </Button>
          ) : null}
          <Button autoFocus onClick={handleKeep}>
            <Trans>Stop, keep the work</Trans>
          </Button>
        </>
      }
    />
  )
}

const FinishQuestion = ({ job, onClose }: QuestionProps) => {
  const isAsking = useJobs((state) => state.views.get(job.id)?.group === 'needsYou')
  const { title } = job

  const handleHandIn = () => {
    onClose()
    askForHandIn(job.id)
  }

  const handleStop = () => {
    onClose()
    stopForReview(job.id)
  }

  return (
    <Frame
      title={<Trans>“{title}” is still being worked on</Trans>}
      description={
        <>
          <p>
            {isAsking ? (
              <Trans>Its agent waits for an answer from you, so it can only hand in once you have given one.</Trans>
            ) : (
              <Trans>
                Its agent can finish this turn and hand in, which takes a while. Until then the job stays where it is.
              </Trans>
            )}
          </p>
          <p>
            <Trans>
              Stopping now keeps everything in the worktree, and the job goes to Done as stopped, not as finished.
            </Trans>
          </p>
        </>
      }
      actions={
        <>
          <Cancel />
          <Button variant='outline' onClick={handleStop}>
            <Trans>Stop now and review</Trans>
          </Button>
          {isAsking ? null : (
            <Button autoFocus onClick={handleHandIn}>
              <Trans>Finish the turn and hand in</Trans>
            </Button>
          )}
        </>
      }
    />
  )
}

const CloseQuestion = ({ job, onClose }: QuestionProps) => {
  const hasThread = useWorkspace((state) => state.threads.some((thread) => thread.id === job.threadId))
  const { title } = job

  const handleClose = (how: 'anotherWay' | 'notNeeded') => {
    onClose()
    closeJob(job.id, how)
  }

  return (
    <Frame
      title={hasThread ? <Trans>Close “{title}”?</Trans> : <Trans>Close “{title}” without running it?</Trans>}
      description={
        <p>
          {hasThread ? (
            <Trans>Its thread is settled, and the work it did stays where it is.</Trans>
          ) : (
            <Trans>No agent starts. Jobs that wait for it can go on.</Trans>
          )}
        </p>
      }
      actions={
        <>
          <Cancel />
          <Button variant='outline' onClick={() => handleClose('notNeeded')}>
            <Trans>Not needed</Trans>
          </Button>
          <Button autoFocus onClick={() => handleClose('anotherWay')}>
            <Trans>Done another way</Trans>
          </Button>
        </>
      }
    />
  )
}

const ReopenQuestion = ({ job, onClose }: QuestionProps) => {
  const { t } = useLingui()
  const { title } = job

  return (
    <RequestQuestion
      title={<Trans>What should change in “{title}”?</Trans>}
      description={<Trans>The same agent goes on in the same thread and worktree, and hands in again.</Trans>}
      placeholder={t`The button should be on the left, and the tests are missing.`}
      draftKey={`reopen:${job.id}`}
      onSend={(request) => reopenJob(job.id, request)}
      onClose={onClose}
    />
  )
}

const ReturnPlanQuestion = ({ job, onClose }: QuestionProps) => {
  const { t } = useLingui()
  const { title } = job

  return (
    <RequestQuestion
      title={<Trans>What should the plan for “{title}” do differently?</Trans>}
      description={<Trans>The agent writes a new plan and waits for your yes again. It builds nothing yet.</Trans>}
      placeholder={t`Keep the old settings file, and do the tests first.`}
      draftKey={`plan:${job.id}`}
      onSend={(request) => returnPlan(job.id, request)}
      onClose={onClose}
    />
  )
}

type RequestQuestionProps = {
  draftKey: string
  title: ReactNode
  description: ReactNode
  placeholder: string
  onSend: (request: string) => Promise<boolean>
  onClose: () => void
}

const RequestQuestion = ({ draftKey, title, description, placeholder, onSend, onClose }: RequestQuestionProps) => {
  const { t } = useLingui()
  const [request, setRequest] = useTextDraft(draftKey)
  const isEmpty = request.trim() === ''

  const handleSend = () => {
    if (isEmpty) return
    onClose()
    void onSend(request)
    setRequest('')
  }

  return (
    <Frame
      title={title}
      description={<p>{description}</p>}
      actions={
        <>
          <Cancel />
          <Button disabled={isEmpty} onClick={handleSend}>
            <Trans>Ask for this</Trans>
          </Button>
        </>
      }
    >
      <Textarea
        autoFocus
        value={request}
        aria-label={t`What should change`}
        placeholder={placeholder}
        onChange={(event) => setRequest(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !event.metaKey) return
          event.preventDefault()
          handleSend()
        }}
        className='min-h-28 text-[13px]'
      />
    </Frame>
  )
}
