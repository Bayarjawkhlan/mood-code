import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { useEnvironments } from '@/features/environments/store'
import { withEnvironment } from '@/features/environments/utils'
import { PROVIDERS } from '@/features/models/constants'
import { useCapabilities } from '@/features/models/store'
import { useSchedules } from '@/features/schedules/store'
import { threadRingState } from '@/features/sidebar/utils'
import { answersOf, goTo, isComplete, pickOption, setOwnText, startDraft } from '@/features/threads/questions'
import { usePendingApprovals, usePendingQuestions, useQuestionDrafts } from '@/features/threads/store'
import { liveSummary, workedSummary } from '@/features/threads/tool-runs'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import { answerApproval, answerQuestion } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { formatDuration, lastActivityAt, setThreadUnread } from '@/features/workspace/utils'
import { shownWorktree } from '@/features/worktrees/targets'
import { timeAgo, useDateFormat } from '@/lib/dates'
import type { ApprovalDecision } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { CornerDownLeftIcon, InboxIcon } from 'lucide-react'
import { lastReply, lastTurnTools, turnCount } from '../sections'
import type { InboxEntry } from '../types'
import { approvalVerb, reasonLabel } from '../utils'

type InboxDetailProps = { entry: InboxEntry | null; now: number; onOpen: (threadId: string) => void }

export const InboxDetail = ({ entry, now, onOpen }: InboxDetailProps) => {
  if (!entry) {
    return (
      <aside className='flex w-[clamp(20rem,42%,36rem)] shrink-0 flex-col items-center justify-center gap-2 border-l border-line px-8 text-center text-[13px] text-muted-foreground'>
        <InboxIcon aria-hidden className='size-5' />
        <Trans>Select a thread to see what it needs.</Trans>
      </aside>
    )
  }
  return <Detail key={entry.thread.id} entry={entry} now={now} onOpen={onOpen} />
}

const Detail = ({ entry, now, onOpen }: InboxDetailProps & { entry: InboxEntry }) => {
  const { t } = useLingui()
  const { thread, reason } = entry
  const scheduleId = thread.schedule?.role === 'run' ? thread.schedule.scheduleId : null

  const project = useWorkspace((state) => state.projects.find((item) => item.id === thread.projectId) ?? null)
  const scheduleName = useSchedules((state) =>
    scheduleId === null ? null : (state.schedules.find((schedule) => schedule.id === scheduleId)?.name ?? null)
  )
  const environments = useEnvironments((state) => state.environments)
  const approvals = usePendingApprovals(thread.id)
  const questions = usePendingQuestions(thread.id)
  const canAllowForThread = useCapabilities(thread.agent)?.allowForSession === true
  useDateFormat()

  const agent = PROVIDERS.find((provider) => provider.id === thread.agent)?.label ?? thread.agent
  const approval = reason === 'approval' ? approvals[0] : undefined
  const question = reason === 'question' ? questions[0] : undefined
  const projectName =
    scheduleId === null
      ? withEnvironment(project?.name ?? t`No project`, thread.environmentId, environments)
      : (scheduleName ?? t`Deleted automation`)
  const kicker = question ? t`${agent} asks` : approval ? t`${agent} needs approval` : reasonLabel(reason)
  const turn = turnCount(thread.items)
  const age = timeAgo(lastActivityAt(thread), now)
  const title = thread.title
  const worktree = shownWorktree(thread)
  const reply = lastReply(thread.items)
  const footer = (
    <Button variant='outline' onClick={() => onOpen(thread.id)}>
      <Trans>Open thread</Trans>
      <CornerDownLeftIcon aria-hidden className='opacity-60' />
    </Button>
  )
  const intro = (
    <>
      <div className='flex items-center gap-2'>
        <StatusRing state={threadRingState(thread, approval !== undefined || question !== undefined)} />
        <span className={cn('label', question || approval ? 'text-warn' : 'text-fg2')}>{kicker}</span>
        <span className='ml-auto font-mono text-[11.5px] text-muted-foreground tabular-nums'>
          {turn > 0 ? (
            <Trans>
              turn {turn} · {age}
            </Trans>
          ) : (
            age
          )}
        </span>
      </div>
      <h2 className='mt-2 text-[17px] leading-6 font-medium select-text'>{title}</h2>
      <p className='mt-1 flex min-w-0 items-center gap-2 font-mono text-[11.5px] text-muted-foreground'>
        <span className='min-w-0 truncate'>{projectName}</span>
        {worktree ? <span className='min-w-0 truncate'>{worktree.branch}</span> : null}
        <span className='shrink-0'>{agent}</span>
      </p>
      {reply ? (
        <p className='mt-5 line-clamp-[12] text-[14px] leading-6 whitespace-pre-wrap text-fg2 select-text'>{reply}</p>
      ) : null}
    </>
  )
  return (
    <aside
      aria-label={t`Details of ${title}`}
      className='flex w-[clamp(20rem,42%,36rem)] shrink-0 flex-col border-l border-line'
    >
      {question ? (
        <QuestionForm key={question.requestId} threadId={thread.id} pending={question} intro={intro} footer={footer} />
      ) : approval ? (
        <ApprovalForm
          key={approval.requestId}
          threadId={thread.id}
          approval={approval}
          canAllowForThread={canAllowForThread}
          intro={intro}
          footer={footer}
        />
      ) : (
        <>
          <Body>
            {intro}
            <WorkSummary thread={thread} />
          </Body>
          <Footer>
            {thread.unread ? (
              <Button variant='ghost' onClick={() => setThreadUnread(thread.id, false)}>
                <Trans>Mark as read</Trans>
              </Button>
            ) : null}
            {footer}
          </Footer>
        </>
      )}
    </aside>
  )
}

const Body = ({ children }: { children: ReactNode }) => (
  <div className='min-h-0 flex-1 overflow-y-auto px-7 pt-6 pb-5'>{children}</div>
)

const Footer = ({ children }: { children: ReactNode }) => (
  <div className='flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-7 py-4'>{children}</div>
)

const WorkSummary = ({ thread }: { thread: Thread }) => {
  const tools = lastTurnTools(thread.items)
  const isRunning = thread.turnStartedAt !== null
  const duration = isRunning || thread.lastTurnDurationMs === null ? null : formatDuration(thread.lastTurnDurationMs)
  if (tools.length === 0 && duration === null) return null
  const summary = isRunning ? liveSummary(tools) : workedSummary(duration, tools)
  return (
    <p className={cn('mt-4 font-mono text-[11.5px]', isRunning ? 'text-signal' : 'text-muted-foreground')}>{summary}</p>
  )
}

const EMPTY_TEXT = ''

type QuestionFormProps = { threadId: string; pending: PendingQuestion; intro: ReactNode; footer: ReactNode }

const QuestionForm = ({ threadId, pending, intro, footer }: QuestionFormProps) => {
  const { t } = useLingui()

  const saved = useQuestionDrafts((state) => state.byRequest[pending.requestId])
  const saveDraft = useQuestionDrafts((state) => state.save)

  const [isSending, setIsSending] = useState(false)

  const initial = useMemo(() => startDraft(pending.questions.length), [pending.questions.length])
  const draft = saved ?? initial

  const update = (next: typeof draft) => saveDraft(pending.requestId, next)

  const handleSubmit = () => {
    const answers = answersOf(draft, pending.questions)
    if (!answers || isSending) return
    setIsSending(true)
    void answerQuestion(threadId, pending.requestId, answers)
  }

  const handleTextKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    handleSubmit()
  }

  const complete = isComplete(draft, pending.questions)
  return (
    <>
      <Body>
        {intro}
        <div className='mt-6 flex flex-col gap-6'>
          {pending.questions.map((question, index) => {
            const entry = draft.entries[index]
            return (
              <fieldset key={index} disabled={isSending} className='flex flex-col gap-2'>
                <legend className='mb-2 text-[14px] font-medium select-text'>{question.question}</legend>
                <div
                  role={question.multiSelect ? 'group' : 'radiogroup'}
                  aria-label={question.question}
                  className='flex flex-col gap-2'
                >
                  {question.options.map((option, optionIndex) => {
                    const isPicked = entry?.picked.includes(optionIndex) === true
                    return (
                      <button
                        key={optionIndex}
                        type='button'
                        role={question.multiSelect ? 'checkbox' : 'radio'}
                        aria-checked={isPicked}
                        onClick={() => update(pickOption(goTo(draft, index), pending.questions, optionIndex))}
                        className={cn(
                          'flex items-start gap-3 rounded-[3px] border px-3.5 py-3 text-left focus-ring disabled:opacity-60',
                          isPicked ? 'border-foreground' : 'border-line hover:border-line2 hover:bg-raise/50'
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            'mt-0.5 flex size-4 shrink-0 items-center justify-center border',
                            question.multiSelect ? 'rounded-[3px]' : 'rounded-full',
                            isPicked ? 'border-foreground' : 'border-muted-foreground'
                          )}
                        >
                          {isPicked ? (
                            <span
                              className={cn(
                                'size-2 bg-foreground',
                                question.multiSelect ? 'rounded-[1px]' : 'rounded-full'
                              )}
                            />
                          ) : null}
                        </span>
                        <span className='flex min-w-0 flex-col gap-0.5'>
                          <span className='text-[14px]'>{option.label}</span>
                          {option.description ? (
                            <span className='text-[13px] text-muted-foreground'>{option.description}</span>
                          ) : null}
                        </span>
                      </button>
                    )
                  })}
                </div>
                <label className='mt-3 flex flex-col gap-2'>
                  <span className='label'>
                    <Trans>Or answer in your words</Trans>
                  </span>
                  <input
                    value={entry?.text ?? EMPTY_TEXT}
                    placeholder={t`Type an answer`}
                    onChange={(event) => update(setOwnText(goTo(draft, index), event.target.value))}
                    onKeyDown={handleTextKeyDown}
                    className='h-9 input-field px-3 text-[14px]'
                  />
                </label>
              </fieldset>
            )
          })}
        </div>
      </Body>
      <Footer>
        <Button disabled={!complete || isSending} onClick={handleSubmit}>
          <Trans>Send answer</Trans>
        </Button>
        {footer}
      </Footer>
    </>
  )
}

const diffLineClass = (line: string) => {
  if (line.startsWith('+')) return 'text-diff-added'
  if (line.startsWith('-')) return 'text-diff-deleted'
  return undefined
}

type ApprovalFormProps = {
  threadId: string
  approval: PendingApproval
  canAllowForThread: boolean
  intro: ReactNode
  footer: ReactNode
}

const ApprovalForm = ({ threadId, approval, canAllowForThread, intro, footer }: ApprovalFormProps) => {
  const { t } = useLingui()

  const [reason, setReason] = useState('')
  const [answering, setAnswering] = useState<ApprovalDecision | null>(null)

  // The form stays disabled after an answer: the request leaves once the CLI reports it resolved.
  const handleAnswer = (decision: ApprovalDecision) => {
    if (answering) return
    setAnswering(decision)
    const typed = decision === 'deny' ? reason.trim() : ''
    void answerApproval(threadId, approval.requestId, decision, typed || null)
  }

  const handleReasonKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || !reason.trim()) return
    event.preventDefault()
    handleAnswer('deny')
  }

  const verb = approvalVerb(approval.kind, approval.tool)
  const tool = approval.tool
  const lines = approval.detail.split('\n')
  return (
    <>
      <Body>
        {intro}
        <div className='mt-6 flex flex-col gap-3'>
          <p className='text-[14px] font-medium'>
            <Trans>Allow {tool}?</Trans>
            <span className='ml-2 label text-warn'>{verb}</span>
          </p>
          {approval.detail ? (
            <pre className='max-h-64 overflow-auto rounded-[3px] border border-line bg-panel px-3 py-2 font-mono text-[12px] whitespace-pre-wrap select-text'>
              {approval.kind === 'command'
                ? approval.detail
                : lines.map((line, index) => (
                    <span
                      key={index}
                      className={cn('block min-h-lh', index === 0 ? 'font-medium' : diffLineClass(line))}
                    >
                      {line}
                    </span>
                  ))}
            </pre>
          ) : null}
          <label className='mt-2 flex flex-col gap-2'>
            <span className='label'>
              <Trans>Or tell it why not</Trans>
            </span>
            <input
              value={reason}
              disabled={answering !== null}
              placeholder={t`Type a reason to deny`}
              onChange={(event) => setReason(event.target.value)}
              onKeyDown={handleReasonKeyDown}
              className='h-9 input-field px-3 text-[14px]'
            />
          </label>
        </div>
      </Body>
      <Footer>
        <Button disabled={answering !== null} onClick={() => handleAnswer('once')}>
          <Trans>Allow once</Trans>
        </Button>
        {canAllowForThread ? (
          <Button variant='outline' disabled={answering !== null} onClick={() => handleAnswer('session')}>
            <Trans>Allow for this thread</Trans>
          </Button>
        ) : null}
        <Button variant='ghost' disabled={answering !== null} onClick={() => handleAnswer('deny')}>
          {reason.trim() ? <Trans>Deny with reason</Trans> : <Trans>Deny</Trans>}
        </Button>
        <span className='flex-1' />
        {footer}
      </Footer>
    </>
  )
}
