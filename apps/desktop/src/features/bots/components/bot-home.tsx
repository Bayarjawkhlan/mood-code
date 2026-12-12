import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { AccessNotches } from '@/components/access-notches'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { approvalVerb } from '@/features/inbox/utils'
import { useProviders } from '@/features/models/store'
import { providerLabel } from '@/features/models/utils'
import { latestPullRequest } from '@/features/pull-requests/utils'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { threadRingState } from '@/features/sidebar/utils'
import { usePendingApprovals, usePendingQuestions } from '@/features/threads/store'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import { answerApproval } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { lastActivityAt } from '@/features/workspace/utils'
import { timeAgo, useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { ApprovalDecision, Bot } from '@/lib/ipc'
import { CircleHelpIcon, MessageSquareIcon, ShieldIcon } from 'lucide-react'
import { useBots } from '../store'
import { sourceTag, useBotNeedsYou } from '../utils'
import { chatOf, workersOf } from '../views'
import { BotAvatar } from './bot-avatar'
import { SourceTag } from './source-tag'

export const BotHome = ({ bot, now }: { bot: Bot; now: number }) => {
  const navigate = useNavigate()
  const translate = useTranslate()

  const threads = useWorkspace((state) => state.threads)
  const instance = useProviders((state) => state.instances.find((item) => item.id === bot.instanceId) ?? null)
  const setSection = useBots((state) => state.setSection)
  const needsYou = useBotNeedsYou(bot.id)

  const handleOpen = (threadId: string) => {
    if (chatOf(threads, bot.id)?.id === threadId) setSection(bot.id, 'chat')
    else void navigate({ to: '/threads/$threadId', params: { threadId } })
  }

  const workers = workersOf(threads, bot.id)
  const chat = chatOf(threads, bot.id)
  const asking = chat ? [chat, ...workers] : workers
  const level = Math.max(
    0,
    ACCESS_OPTIONS.findIndex((option) => option.id === bot.accessOwner)
  )
  const accessLabel = translate(ACCESS_OPTIONS[level]?.label ?? ACCESS_OPTIONS[0].label)
  const agent = instance ? `${providerLabel(instance.kind)} · ${instance.displayName}` : bot.instanceId
  const name = bot.name
  return (
    <div className='h-full overflow-y-auto'>
      <div className='mx-auto flex max-w-4xl flex-col gap-8 px-8 py-7'>
        <header className='flex items-start gap-4'>
          <BotAvatar size='lg' />
          <div className='flex min-w-0 flex-1 flex-col gap-1'>
            <h1 className='text-lg font-medium'>{name}</h1>
            <p className='text-[13.5px] text-fg2'>
              {bot.purpose ?? (
                <button type='button' className='path-link' onClick={() => setSection(bot.id, 'soul')}>
                  <Trans>Say who {name} is in SOUL.md</Trans>
                </button>
              )}
            </p>
            <p className='flex flex-wrap items-center gap-2 font-mono text-[11.5px] text-muted-foreground'>
              <span>{agent}</span>
              {bot.model ? <span>· {bot.model}</span> : null}
              <span className='flex items-center gap-1.5'>
                <AccessNotches level={level} />
                {accessLabel}
              </span>
              <span>{bot.projects.map((project) => project.name).join(', ')}</span>
            </p>
          </div>
          <Button variant='secondary' onClick={() => setSection(bot.id, 'chat')}>
            <MessageSquareIcon data-icon='inline-start' />
            <Trans>Message {name}</Trans>
          </Button>
        </header>

        <section className='flex flex-col gap-2'>
          <h2 className='label'>
            <Trans>Needs you</Trans> {needsYou > 0 ? <span className='text-warn'>{needsYou}</span> : null}
          </h2>
          {needsYou === 0 ? (
            <p className='text-[13px] text-muted-foreground'>
              <Trans>Nothing waits for you. Approvals and questions from {name} and its workers show here.</Trans>
            </p>
          ) : (
            <>
              {asking.map((thread) => (
                <ThreadRequests key={thread.id} thread={thread} isChat={thread.id === chat?.id} onOpen={handleOpen} />
              ))}
              <p className='text-[12px] text-muted-foreground'>
                <Trans>These are in your Inbox and on your phone too.</Trans>
              </p>
            </>
          )}
        </section>

        <section className='flex flex-col gap-2'>
          <h2 className='label'>
            <Trans>Working on</Trans> {workers.length > 0 ? workers.length : null}
          </h2>
          {workers.length === 0 ? (
            <p className='text-[13px] text-muted-foreground'>
              <Trans>No workers yet. Ask {name} for a code change in its chat and it starts one.</Trans>
            </p>
          ) : (
            <>
              <ul className='flex flex-col border-t border-line'>
                {workers.map((thread) => (
                  <WorkerRow key={thread.id} thread={thread} now={now} onOpen={handleOpen} />
                ))}
              </ul>
              <p className='text-[12px] text-muted-foreground'>
                <Trans>Each worker is a sub-thread of {name}, in its own worktree when it changes code.</Trans>
              </p>
            </>
          )}
        </section>
      </div>
    </div>
  )
}

type ThreadRequestsProps = { thread: Thread; isChat: boolean; onOpen: (threadId: string) => void }

const ThreadRequests = ({ thread, isChat, onOpen }: ThreadRequestsProps) => {
  const approvals = usePendingApprovals(thread.id)
  const questions = usePendingQuestions(thread.id)

  return (
    <>
      {approvals.map((approval) => (
        <ApprovalCard key={approval.requestId} thread={thread} isChat={isChat} approval={approval} />
      ))}
      {questions.map((question) => (
        <QuestionCard key={question.requestId} thread={thread} isChat={isChat} question={question} onOpen={onOpen} />
      ))}
    </>
  )
}

const Source = ({ thread, isChat }: { thread: Thread; isChat: boolean }) => {
  const title = thread.title
  return (
    <p className='flex items-center gap-1.5 text-[12px] text-muted-foreground'>
      <SourceTag tag='CH' />
      {isChat ? <Trans>You, in chat</Trans> : <Trans>You, in chat · worker “{title}”</Trans>}
    </p>
  )
}

type ApprovalCardProps = { thread: Thread; isChat: boolean; approval: PendingApproval }

const ApprovalCard = ({ thread, isChat, approval }: ApprovalCardProps) => {
  const [answering, setAnswering] = useState<ApprovalDecision | null>(null)

  const handleAnswer = (decision: ApprovalDecision) => {
    if (answering) return
    setAnswering(decision)
    void answerApproval(thread.id, approval.requestId, decision)
  }

  const verb = approvalVerb(approval.kind, approval.tool)
  return (
    <article className='flex items-start gap-3 rounded-[3px] border border-line bg-panel px-4 py-3'>
      <ShieldIcon aria-hidden className='mt-0.5 size-4 shrink-0 text-warn' />
      <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
        <h3 className='text-[13.5px] font-medium'>
          <Trans>{verb}: the agent asks first</Trans>
        </h3>
        {approval.detail ? (
          <pre className='max-h-28 overflow-auto rounded-[3px] bg-raise px-2 py-1.5 font-mono text-[12px] whitespace-pre-wrap text-fg2'>
            {approval.detail}
          </pre>
        ) : null}
        <Source thread={thread} isChat={isChat} />
      </div>
      <div className='flex shrink-0 gap-1.5'>
        <Button size='sm' variant='secondary' disabled={answering !== null} onClick={() => handleAnswer('deny')}>
          <Trans>Deny</Trans>
        </Button>
        <Button size='sm' disabled={answering !== null} onClick={() => handleAnswer('once')}>
          <Trans>Approve</Trans>
        </Button>
      </div>
    </article>
  )
}

type QuestionCardProps = {
  thread: Thread
  isChat: boolean
  question: PendingQuestion
  onOpen: (threadId: string) => void
}

const QuestionCard = ({ thread, isChat, question, onOpen }: QuestionCardProps) => {
  const [first] = question.questions
  return (
    <article className='flex items-start gap-3 rounded-[3px] border border-line bg-panel px-4 py-3'>
      <CircleHelpIcon aria-hidden className='mt-0.5 size-4 shrink-0 text-warn' />
      <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
        <h3 className='text-[13.5px] font-medium'>{first?.question}</h3>
        {first?.header ? <p className='text-[13px] text-fg2'>{first.header}</p> : null}
        <Source thread={thread} isChat={isChat} />
      </div>
      <Button size='sm' variant='secondary' onClick={() => onOpen(thread.id)}>
        <Trans>Answer</Trans>
      </Button>
    </article>
  )
}

type WorkerRowProps = { thread: Thread; now: number; onOpen: (threadId: string) => void }

const WorkerRow = ({ thread, now, onOpen }: WorkerRowProps) => {
  const { t } = useLingui()
  const approvals = usePendingApprovals(thread.id)
  const questions = usePendingQuestions(thread.id)
  useDateFormat()

  const pullRequest = latestPullRequest(thread)
  const tag = thread.bot?.role === 'worker' ? sourceTag(thread.bot.source) : 'CH'
  const requester = thread.bot?.role === 'worker' ? thread.bot.requester : null
  const ring = threadRingState(thread, approvals.length + questions.length > 0)
  return (
    <li className='flex h-10 items-center gap-3 border-b border-line text-[13px]'>
      <StatusRing state={ring} className='size-3.5 shrink-0' />
      <button
        type='button'
        onClick={() => onOpen(thread.id)}
        className='min-w-0 flex-1 truncate text-left focus-ring hover:underline'
      >
        {thread.title}
      </button>
      <span className='flex w-40 shrink-0 items-center gap-1.5 truncate text-[12px] text-muted-foreground'>
        <SourceTag tag={tag} />
        {requester === null ? t`You, in chat` : `@${requester}`}
      </span>
      {pullRequest ? (
        <button
          type='button'
          onClick={() => void openUrl(pullRequest.url)}
          className='shrink-0 font-mono text-[11.5px] text-signal hover:underline'
        >
          #{pullRequest.number}
        </button>
      ) : null}
      <span className='w-36 shrink-0 truncate font-mono text-[11.5px] text-muted-foreground'>
        {thread.worktree?.branch ?? t`no worktree`}
      </span>
      <span className='w-10 shrink-0 text-right font-mono text-[11.5px] text-muted-foreground tabular-nums'>
        {timeAgo(lastActivityAt(thread), now)}
      </span>
    </li>
  )
}
