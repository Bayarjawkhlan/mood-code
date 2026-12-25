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
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { rangeLabel } from '@/features/review-notes/notes'
import { useReviewNotes } from '@/features/review-notes/store'
import type { ReviewNote } from '@/features/review-notes/types'
import { useWorkspace } from '@/features/workspace/store'
import { cn } from '@/lib/utils'
import { focusOpener, lastPlace } from '../board-dom'
import { useJobDialogs } from '../dialogs'
import type { JobAsk } from '../dialogs'
import { useTextDraft } from '../drafts'
import { canStartAnyway } from '../engine'
import {
  branchTickText,
  canThrowAway,
  deleteQuestion,
  isTheirs,
  settleQuestion,
  startQuestion,
  stopQuestion,
  throwAwayQuestion
} from '../questions'
import type { QuestionLine } from '../questions'
import { readRemains } from '../remains'
import type { JobRemains } from '../remains'
import { jobReviewKey, requestWithNotes } from '../review'
import {
  askForHandIn,
  goOnJob,
  reopenJob,
  returnPlan,
  startAsMine,
  stopForReview,
  takeOffQueue,
  throwAwayBranch,
  throwAwayWork
} from '../runner'
import { useJobs } from '../store'
import type { Job } from '../types'
import { acceptJob, closeJob, deleteJobAndReport } from '../utils'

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
          if (shown) focusOpener(lastPlace(), shown.job.id)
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
    case 'settle':
      return <SettleQuestion {...props} />
    case 'close':
      return <CloseQuestion {...props} />
    case 'reopen':
      return <ReopenQuestion {...props} />
    case 'throwAway':
      return <ThrowAwayQuestion {...props} />
    case 'returnPlan':
      return <ReturnPlanQuestion {...props} />
    case 'delete':
      return <DeleteQuestion {...props} />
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

const Lines = ({ lines }: { lines: ReadonlyArray<QuestionLine> }) =>
  lines.map(({ text, isWarning }) => (
    <p key={text} className={isWarning ? 'text-warn' : undefined}>
      {text}
    </p>
  ))

const DeleteQuestion = ({ job, onClose }: QuestionProps) => {
  const { title, lines } = deleteQuestion(job)
  return (
    <Frame
      title={title}
      description={<Lines lines={lines} />}
      actions={
        <>
          <Cancel />
          <Button
            variant='destructive'
            onClick={() => {
              onClose()
              deleteJobAndReport(job.id)
            }}
          >
            <Trans>Delete the job and its report</Trans>
          </Button>
        </>
      }
    />
  )
}

type StartProps = QuestionProps & { warnings: Extract<MoveAsk, { kind: 'start' }>['warnings'] }

const StartQuestion = ({ job, warnings, onClose }: StartProps) => {
  const canStart = canStartAnyway(warnings)
  const asker = warnings.find((warning) => warning.kind === 'asker')
  const isAboutThem = isTheirs(warnings)
  const name = asker?.name ?? ''
  const { title, lines } = startQuestion(job, warnings)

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
      title={title}
      description={<Lines lines={lines} />}
      actions={
        <>
          <Cancel />
          {canStart && isAboutThem ? (
            <Button variant='outline' onClick={handleStartAsMine}>
              <Trans>Start as my own</Trans>
            </Button>
          ) : null}
          {canStart ? (
            <Button autoFocus onClick={handleStart}>
              {asker ? (
                <Trans>Start for {name}</Trans>
              ) : isAboutThem && warnings.length === 1 ? (
                <Trans>Start as it is</Trans>
              ) : (
                <Trans>Start anyway</Trans>
              )}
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

const GiveUpQuestion = ({ job, onClose }: QuestionProps) => {
  const remains = useRemains(job)
  const [alsoBranch, setAlsoBranch] = useState(false)
  const { title, lines } = stopQuestion(job, { remains, alsoBranch })
  const lost = remains && canThrowAway(remains) ? remains : null

  const handleKeep = () => {
    onClose()
    takeOffQueue(job.id)
  }

  const handleThrowAway = () => {
    onClose()
    if (lost) void throwAwayWork(job.id, lost, { alsoBranch })
  }

  return (
    <Frame
      title={title}
      description={<Lines lines={lines} />}
      actions={
        <>
          <Cancel />
          {lost ? (
            <Button variant={alsoBranch ? 'destructive' : 'outline'} onClick={handleThrowAway}>
              <Trans>Stop and throw away</Trans>
            </Button>
          ) : null}
          <Button autoFocus onClick={handleKeep}>
            <Trans>Stop, keep the work</Trans>
          </Button>
        </>
      }
    >
      {lost ? <BranchTick remains={lost} isTicked={alsoBranch} onChange={setAlsoBranch} /> : null}
    </Frame>
  )
}

type BranchTickProps = { remains: JobRemains; isTicked: boolean; onChange: (isTicked: boolean) => void }

const NAMED_COMMITS = 6

// The one way a branch with work on it goes, and it names every commit first.
const BranchTick = ({ remains, isTicked, onChange }: BranchTickProps) => {
  if (remains.only.length === 0) return null
  return (
    <div className='flex flex-col gap-2 border-t border-line pt-3 text-[13px]'>
      <label className='flex items-start gap-2.5'>
        <Checkbox checked={isTicked} onCheckedChange={(checked) => onChange(checked === true)} className='mt-0.5' />
        <span className='min-w-0 wrap-anywhere text-foreground'>{branchTickText(remains)}</span>
      </label>
      <CommitList only={remains.only} className='pl-6.5' />
    </div>
  )
}

type CommitListProps = { only: JobRemains['only']; className?: string }

const CommitList = ({ only, className }: CommitListProps) => {
  const { t } = useLingui()

  const more = only.length - NAMED_COMMITS
  return (
    <ul aria-label={t`Commits`} className={cn('flex flex-col gap-0.5 text-[12px] text-muted-foreground', className)}>
      {only.slice(0, NAMED_COMMITS).map(({ commit, summary }) => (
        <li key={commit} className='flex gap-2'>
          <span className='shrink-0 font-mono text-[11.5px]'>{commit.slice(0, 7)}</span>
          <span className='min-w-0 truncate'>{summary}</span>
        </li>
      ))}
      {more > 0 ? (
        <li>
          <Trans>and {more} more</Trans>
        </li>
      ) : null}
    </ul>
  )
}

const SettleQuestion = ({ job, onClose }: QuestionProps) => {
  const remains = useRemains(job)
  const [alsoBranch, setAlsoBranch] = useState(false)
  const { title, lines } = settleQuestion(job, { remains, alsoBranch })

  const handleFinish = () => {
    onClose()
    if (alsoBranch && remains) void throwAwayBranch(job.id, remains).then((isGone) => isGone && acceptJob(job.id))
    else acceptJob(job.id)
  }

  return (
    <Frame
      title={title}
      description={<Lines lines={lines} />}
      actions={
        <>
          <Cancel />
          <Button
            autoFocus
            variant={alsoBranch ? 'destructive' : 'default'}
            disabled={remains === undefined}
            onClick={handleFinish}
          >
            {alsoBranch ? <Trans>Finish and delete its work</Trans> : <Trans>Finish</Trans>}
          </Button>
        </>
      }
    >
      {remains && canThrowAway(remains) ? (
        <BranchTick remains={remains} isTicked={alsoBranch} onChange={setAlsoBranch} />
      ) : null}
    </Frame>
  )
}

const ThrowAwayQuestion = ({ job, onClose }: QuestionProps) => {
  const remains = useRemains(job)
  const { title, lines } = throwAwayQuestion(job, remains)
  const lost = remains && canThrowAway(remains) ? remains : null

  const handleThrowAway = () => {
    onClose()
    if (!lost) return
    void throwAwayBranch(job.id, lost).then((isGone) => isGone && closeJob(job.id, 'notNeeded', { canUndo: false }))
  }

  return (
    <Frame
      title={title}
      description={<Lines lines={lines} />}
      actions={
        <>
          <Cancel />
          <Button variant='destructive' disabled={lost === null} onClick={handleThrowAway}>
            <Trans>Throw away</Trans>
          </Button>
        </>
      }
    >
      {lost && lost.only.length > 0 ? <CommitList only={lost.only} /> : null}
    </Frame>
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

const NO_NOTES: ReadonlyArray<ReviewNote> = []

const ReopenQuestion = ({ job, onClose }: QuestionProps) => {
  const { t } = useLingui()
  const notes = useReviewNotes((state) => state.reviews[jobReviewKey(job.id)]) ?? NO_NOTES
  const { title } = job

  return (
    <RequestQuestion
      title={<Trans>What should change in “{title}”?</Trans>}
      description={<Trans>The same agent goes on in the same thread and worktree, and hands in again.</Trans>}
      placeholder={t`The button should be on the left, and the tests are missing.`}
      draftKey={`reopen:${job.id}`}
      notes={notes}
      onSend={(request) => {
        useReviewNotes.getState().removeSent(jobReviewKey(job.id), new Set(notes.map((note) => note.id)))
        useJobDialogs.getState().setReading(null)
        return reopenJob(job.id, requestWithNotes(request, notes))
      }}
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
  notes?: ReadonlyArray<ReviewNote>
  onSend: (request: string) => Promise<boolean>
  onClose: () => void
}

const RequestQuestion = ({
  draftKey,
  title,
  description,
  placeholder,
  notes = NO_NOTES,
  onSend,
  onClose
}: RequestQuestionProps) => {
  const { t } = useLingui()
  const [request, setRequest] = useTextDraft(draftKey)
  const isEmpty = request.trim() === '' && notes.length === 0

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
      {notes.length === 0 ? null : (
        <div className='flex flex-col gap-1.5 text-[12.5px]'>
          <p className='text-fg2'>
            <Plural value={notes.length} one='# note on its lines goes along:' other='# notes on its lines go along:' />
          </p>
          <ul className='flex max-h-40 flex-col gap-1 overflow-y-auto'>
            {notes.map((note) => (
              <li key={note.id} className='flex flex-col'>
                <span className='font-mono text-[11.5px] wrap-anywhere text-muted-foreground'>
                  {note.path}:{rangeLabel(note)}
                </span>
                <span className='line-clamp-2 wrap-anywhere text-foreground'>{note.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Frame>
  )
}
